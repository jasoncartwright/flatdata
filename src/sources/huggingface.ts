/** Datasets on Hugging Face. Its models and apps are left to be opened like files on any site. */
import { isDataFile, isParquet } from "../data/format.ts";
import type { ReadOptions } from "./api.ts";
import { nextLink, readList } from "./api.ts";
import { findVersionByDate } from "./find-version.ts";
import { readFlatCommit } from "./flat.ts";
import type {
	DataFile,
	FileList,
	Neighbours,
	Owner,
	Place,
	Ref,
	RefPage,
	RepositoryPage,
	Source,
	Version,
	VersionPage,
} from "./source.ts";
import { decodeSegment, encodePath, FLAT_TOPIC, protectPath, splitTarget } from "./source.ts";

const HOSTS = new Set(["huggingface.co", "www.huggingface.co", "hf.co"]);
const API = "https://huggingface.co/api/datasets";
const ROUTES = new Set(["blob", "resolve", "raw", "tree", "blame", "commits"]);
const NAME = /^(?!\.{1,2}$)[\w.-]{1,100}$/u;
/** Pages of the site that look like the name of an owner. */
const RESERVED = new Set([
	"api",
	"blog",
	"collections",
	"datasets",
	"docs",
	"join",
	"learn",
	"login",
	"models",
	"new",
	"organizations",
	"papers",
	"posts",
	"pricing",
	"settings",
	"spaces",
	"tasks",
]);
const DEFAULT_REF = "main";
const MAX_FILE_PAGES = 10;
const COMMITS_PER_PAGE = 100;
const VERSIONS_PER_PAGE = 10;
/** How many commits to ask about at once when looking for the ones that changed a file. */
const COMMITS_AT_ONCE = 6;
const MAX_OWNED = 1000;
const OPTIONS: ReadOptions = { thing: "Dataset", isPublicOnly: true };

interface TreeEntry {
	path: string;
	type: string;
	size?: number;
}

interface CommitResponse {
	id: string;
	title: string;
	message?: string;
	date: string;
}

interface PathResponse {
	lastCommit?: { id: string; title: string; date: string };
}

interface RefsResponse {
	branches?: Array<{ name: string }>;
	tags?: Array<{ name: string }>;
}

interface DatasetResponse {
	id: string;
	description?: string;
	tags?: Array<string>;
}

interface Location {
	owner: string;
	name: string;
	/** Branch, tag or commit named in the address. Absent means the default branch. */
	ref?: string;
	path?: string;
	folder?: string;
}

function addressOf({ owner, name, ref, path, folder }: Location): string {
	const base = `/huggingface.co/datasets/${owner}/${name}`;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const isAmbiguous = ROUTES.has(target?.split("/", 1)[0] ?? "");
	const route = path === undefined ? "tree" : "blob";
	return protectPath(
		ref === undefined && !isAmbiguous
			? base + suffix
			: `${base}/${route}/${encodeURIComponent(ref ?? DEFAULT_REF)}${suffix}`,
	);
}

function apiUrl({ owner, name }: Location, path: string, query?: Record<string, string>): string {
	const params = query === undefined ? "" : `?${new URLSearchParams(query).toString()}`;
	return `${API}/${owner}/${name}/${path}${params}`;
}

async function listFiles(location: Location): Promise<FileList> {
	const { ref = DEFAULT_REF } = location;
	const files: Array<DataFile> = [];
	let parquetCount = 0;
	let url: string | undefined = apiUrl(location, `tree/${encodeURIComponent(ref)}`, {
		recursive: "true",
	});
	for (let page = 1; page <= MAX_FILE_PAGES && url !== undefined; page += 1) {
		// Each page has to arrive before the next one's address is known.
		const list: { files: Array<DataFile>; parquetCount: number; next?: string } = await readList(
			url,
			(entries: Array<TreeEntry>, response) => {
				const all = entries.filter(({ type }) => type === "file");
				const next = nextLink(response);
				return {
					files: all.flatMap(({ path, size }) =>
						isDataFile(path)
							? [{ path, size, address: addressOf({ ...location, path, folder: undefined }) }]
							: [],
					),
					parquetCount: all.filter(({ path }) => isParquet(path)).length,
					next: next?.startsWith(`${API}/`) ? next : undefined,
				};
			},
			OPTIONS,
		);
		files.push(...list.files);
		parquetCount += list.parquetCount;
		url = list.next;
	}
	return { files, isPartial: url !== undefined, parquetCount };
}

/** Commits to the whole dataset, as it can't list those to one file. */
async function readCommits(
	location: Location,
	page: number,
	from = location.ref ?? DEFAULT_REF,
): Promise<VersionPage> {
	const url = apiUrl(location, `commits/${encodeURIComponent(from)}`, {
		limit: String(COMMITS_PER_PAGE),
		p: String(page - 1),
	});
	return await readList(
		url,
		(commits: Array<CommitResponse>, response) => ({
			versions: commits.map(({ id, title, message, date }): Version => ({
				id,
				date,
				message: title,
				...readFlatCommit(message ?? "", location.path ?? ""),
			})),
			hasMore: page * COMMITS_PER_PAGE < Number(response.headers.get("x-total-count") ?? 0),
		}),
		OPTIONS,
	);
}

/** The version of the file that was there after a commit. Nothing means there wasn't a file. */
async function readVersionAt(location: Location, commit: string): Promise<Version | undefined> {
	const form = new URLSearchParams({ paths: location.path ?? "", expand: "true" });
	const { version } = await readList(
		apiUrl(location, `paths-info/${encodeURIComponent(commit)}`),
		([found]: Array<PathResponse>) => {
			const { id, title, date } = found?.lastCommit ?? {};
			return {
				version:
					id === undefined || date === undefined ? undefined : { id, date, message: title ?? "" },
			};
		},
		{ ...OPTIONS, form },
	);
	return version;
}

/** Goes back through the commits, a page at a time and only as far as it is asked to. */
class CommitWalk {
	private readonly location: Location;
	private readonly from: string | undefined;
	private readonly commits: Array<Version> = [];
	private nextPage = 1;
	private hasMore = true;

	constructor(location: Location, from?: string) {
		this.location = location;
		this.from = from;
	}

	async take(start: number, count: number): Promise<Array<Version>> {
		while (this.hasMore && this.commits.length < start + count) {
			await this.load();
		}
		return this.commits.slice(start, start + count);
	}

	/** Where a commit is, or nothing when it isn't among them. */
	async find(id: string, start: number): Promise<number | undefined> {
		for (let at = start; ; at += 1) {
			const [commit] = await this.take(at, 1);
			if (!commit) {
				return undefined;
			}
			if (commit.id === id) {
				return at;
			}
		}
	}

	private async load(): Promise<void> {
		const { versions, hasMore } = await readCommits(this.location, this.nextPage, this.from);
		this.commits.push(...versions);
		this.nextPage += 1;
		this.hasMore = hasMore && versions.length > 0;
	}
}

/**
 * Finds the newest versions of one file. Asking about a commit gives the last one to change the
 * file by then, so a run of commits that left it alone is skipped in one go.
 */
async function readVersions(
	location: Location,
	count: number,
	from?: string,
): Promise<VersionPage> {
	const walk = new CommitWalk(location, from);
	const versions: Array<Version> = [];
	let position = 0;
	while (versions.length < count) {
		const commits = await walk.take(position, COMMITS_AT_ONCE);
		const found = await Promise.all(
			commits.map(async ({ id }) => await readVersionAt(location, id)),
		);
		for (const version of found) {
			if (version && version.id !== versions.at(-1)?.id) {
				versions.push(version);
			}
		}
		const oldest = found.at(-1);
		const at = oldest && (await walk.find(oldest.id, position));
		if (at === undefined) {
			return { versions, hasMore: false };
		}
		position = at + 1;
	}
	return { versions, hasMore: true };
}

async function listVersions(location: Location, page: number, from?: string): Promise<VersionPage> {
	const end = page * VERSIONS_PER_PAGE;
	// What was already looked up for earlier pages is remembered, so only the new part is asked for.
	const { versions, hasMore } = await readVersions(location, end + 1, from);
	return {
		versions: versions.slice(end - VERSIONS_PER_PAGE, end),
		hasMore: hasMore || versions.length > end,
	};
}

async function findVersion(location: Location, version?: string): Promise<Neighbours> {
	const { versions } = await readVersions(location, 2, version);
	return { current: versions[0], previous: versions[1] };
}

async function findVersionAt(location: Location, date: string): Promise<Version | undefined> {
	const read = async (page: number): Promise<VersionPage> => await readCommits(location, page);
	const commit = await findVersionByDate(read, date);
	return commit && (await readVersionAt(location, commit.id));
}

async function listRefs(location: Location): Promise<RefPage> {
	const toRefs = (kind: Ref["kind"], refs: Array<{ name: string }> = []): Array<Ref> =>
		refs.map(({ name }) => ({ name, kind, address: addressOf({ ...location, ref: name }) }));
	return await readList(
		apiUrl(location, "refs"),
		({ branches, tags }: RefsResponse) => ({
			refs: [...toRefs("Branch", branches), ...toRefs("Tag", tags)],
			hasMore: false,
		}),
		OPTIONS,
	);
}

function toOwner(owner: string): Owner {
	const query = new URLSearchParams({
		author: owner,
		sort: "lastModified",
		limit: String(MAX_OWNED),
	});
	return {
		site: "Hugging Face",
		title: owner,
		address: `/huggingface.co/${owner}`,
		webUrl: `https://huggingface.co/${owner}`,
		things: "datasets",
		listRepositories: async (): Promise<RepositoryPage> =>
			await readList(
				`${API}?${query.toString()}`,
				(datasets: Array<DatasetResponse>) => ({
					repositories: datasets.map(({ id, description, tags }) => ({
						name: id.slice(id.indexOf("/") + 1),
						about: description?.replaceAll(/\s+/gu, " ").trim() ?? "",
						address: `/huggingface.co/datasets/${encodePath(id)}`,
						isTagged: tags?.includes(FLAT_TOPIC) ?? false,
					})),
					hasMore: false,
				}),
				OPTIONS,
			),
	};
}

function toPlace(location: Location): Place {
	const { owner, name, ref, path, folder } = location;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const base = `https://huggingface.co/datasets/${owner}/${name}`;
	const hasPath = path !== undefined;
	return {
		site: "Hugging Face",
		thing: "dataset",
		title: `${owner}/${name}`,
		homeAddress: addressOf({ owner, name, ref }),
		address: addressOf(location),
		path,
		folder,
		ref,
		fileRequests: (version = ref) => [
			{ url: `${base}/resolve/${encodeURIComponent(version ?? DEFAULT_REF)}${suffix}` },
		],
		webUrl: (version = ref) =>
			version === undefined && target === undefined
				? base
				: `${base}/${hasPath ? "blob" : "tree"}/${encodeURIComponent(version ?? DEFAULT_REF)}${suffix}`,
		listFiles: async () => await listFiles(location),
		listVersions: hasPath
			? async (page, from) => await listVersions(location, page, from)
			: undefined,
		findVersion: hasPath ? async (version) => await findVersion(location, version) : undefined,
		findVersionAt: hasPath ? async (date) => await findVersionAt(location, date) : undefined,
		listRefs: async () => await listRefs(location),
	};
}

/** Takes the ref off the front of a path: main, or refs/convert/parquet. */
function takeRef(segments: Array<string>): { ref?: string; rest: Array<string> } {
	const length = segments[0] === "refs" ? 3 : 1;
	const ref = segments.slice(0, length).join("/");
	return { ref: ref === DEFAULT_REF ? undefined : ref, rest: segments.slice(length) };
}

export const huggingface: Source = ({ host, segments }) => {
	if (!HOSTS.has(host)) {
		return undefined;
	}
	const [kind = "", ...parts] = segments.map(decodeSegment);
	if (kind !== "datasets") {
		return parts.length === 0 && NAME.test(kind) && !RESERVED.has(kind) ? toOwner(kind) : undefined;
	}
	const [owner = "", name = "", ...rest] = parts;
	if (!NAME.test(owner) || !NAME.test(name)) {
		return "incomplete";
	}
	const hasRef = ROUTES.has(rest[0] ?? "") && rest.length > 1;
	const { ref, rest: target } = hasRef ? takeRef(rest.slice(1)) : { ref: undefined, rest };
	return toPlace({ owner, name, ref, ...splitTarget(target) });
};
