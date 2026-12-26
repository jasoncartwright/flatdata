import { DATA_EXTENSIONS, isDataFile } from "../data/format.ts";
import type { ReadOptions } from "./api.ts";
import { readList } from "./api.ts";
import { findVersionByDate } from "./find-version.ts";
import { readFlatCommit } from "./flat.ts";
import type {
	DataFile,
	FileList,
	Neighbours,
	Owner,
	Place,
	RefPage,
	RepositoryPage,
	Source,
	Version,
	VersionPage,
} from "./source.ts";
import { decodeSegment, encodePath, protectPath, splitTarget } from "./source.ts";

const HOSTS = new Set(["bitbucket.org", "www.bitbucket.org"]);
const API = "https://api.bitbucket.org/2.0/repositories";
const ROUTES = new Set(["src", "raw", "annotate"]);
const NAME = /^(?!\.{1,2}$)[\w.-]{1,100}$/u;
const PER_PAGE = 100;
const MAX_FILE_PAGES = 10;
const MAX_DEPTH = 30;
const OPTIONS: ReadOptions = { isPublicOnly: true };

/** Lists come with the address of the next page. */
interface Page<T> {
	values: Array<T>;
	next?: string;
	size?: number;
}

interface FileResponse {
	path: string;
	size?: number;
}

interface CommitResponse {
	hash: string;
	date: string;
	message: string;
}

interface RefResponse {
	name: string;
	type: string;
	target: { hash: string };
}

interface RepositoryResponse {
	full_name: string;
	name: string;
	description?: string;
}

interface Location {
	workspace: string;
	repo: string;
	/** Branch, tag or commit named in the address. Absent means the default branch. */
	ref?: string;
	path?: string;
	folder?: string;
}

function addressOf({ workspace, repo, ref, path, folder }: Location): string {
	const base = `/bitbucket.org/${workspace}/${repo}`;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const isAmbiguous = ROUTES.has(target?.split("/", 1)[0] ?? "");
	return protectPath(
		ref === undefined && !isAmbiguous
			? base + suffix
			: `${base}/src/${encodeURIComponent(ref ?? "HEAD")}${suffix}`,
	);
}

function apiUrl(
	{ workspace, repo }: Location,
	path: string,
	query: Record<string, string>,
): string {
	return `${API}/${workspace}/${repo}/${path}?${new URLSearchParams(query).toString()}`;
}

async function listFiles(location: Location): Promise<FileList> {
	const names = DATA_EXTENSIONS.map((extension) => `path ~ ".${extension}"`).join(" OR ");
	let url: string | undefined = apiUrl(
		location,
		`src/${encodeURIComponent(location.ref ?? "HEAD")}/`,
		{
			pagelen: String(PER_PAGE),
			max_depth: String(MAX_DEPTH),
			fields: "next,values.path,values.size",
			q: `type="commit_file" AND (${names})`,
		},
	);
	const files: Array<DataFile> = [];
	for (let page = 1; page <= MAX_FILE_PAGES && url !== undefined; page += 1) {
		// Each page has to arrive before the next one's address is known.
		const list: { files: Array<DataFile>; next?: string } = await readList(
			url,
			({ values, next }: Page<FileResponse>) => ({
				files: values.flatMap(({ path, size }) =>
					isDataFile(path)
						? [{ path, size, address: addressOf({ ...location, path, folder: undefined }) }]
						: [],
				),
				next: next?.startsWith(`${API}/`) ? next : undefined,
			}),
			OPTIONS,
		);
		files.push(...list.files);
		url = list.next;
	}
	return { files, isPartial: url !== undefined };
}

async function readCommits(
	location: Location,
	page: number,
	count: number,
	from = location.ref,
): Promise<VersionPage> {
	const { path = "" } = location;
	const url = apiUrl(location, `commits/${encodeURIComponent(from ?? "HEAD")}`, {
		path,
		pagelen: String(count),
		page: String(page),
		fields: "next,values.hash,values.date,values.message",
	});
	return await readList(
		url,
		({ values, next }: Page<CommitResponse>) => ({
			versions: values.map(({ hash, date, message }): Version => ({
				id: hash,
				date,
				message: message.split("\n", 1)[0] ?? "",
				...readFlatCommit(message, path),
			})),
			hasMore: next !== undefined,
		}),
		OPTIONS,
	);
}

async function findVersion(location: Location, version?: string): Promise<Neighbours> {
	const { versions } = await readCommits(location, 1, 2, version);
	return { current: versions[0], previous: versions[1] };
}

async function listRefs(location: Location, page: number): Promise<RefPage> {
	const url = apiUrl(location, "refs", {
		pagelen: String(PER_PAGE),
		page: String(page),
		fields: "next,values.name,values.type,values.target.hash",
	});
	return await readList(
		url,
		({ values, next }: Page<RefResponse>) => ({
			refs: values.map(({ name, type, target }) => ({
				name,
				kind: type === "tag" ? "Tag" : "Branch",
				// Bitbucket can't open a file by a branch with a slash in its name, only by the commit.
				address: addressOf({ ...location, ref: name.includes("/") ? target.hash : name }),
			})),
			hasMore: next !== undefined,
		}),
		OPTIONS,
	);
}

function toOwner(workspace: string): Owner {
	const query = {
		pagelen: String(PER_PAGE),
		sort: "-updated_on",
		fields: "next,values.full_name,values.name,values.description",
	};
	return {
		site: "Bitbucket",
		title: workspace,
		address: `/bitbucket.org/${workspace}`,
		webUrl: `https://bitbucket.org/${workspace}`,
		listRepositories: async (page): Promise<RepositoryPage> =>
			await readList(
				`${API}/${workspace}?${new URLSearchParams({ ...query, page: String(page) }).toString()}`,
				({ values, next }: Page<RepositoryResponse>) => ({
					repositories: values.map(({ full_name: fullName, name, description }) => ({
						name,
						about: description ?? "",
						address: `/bitbucket.org/${encodePath(fullName)}`,
						isTagged: false,
					})),
					hasMore: next !== undefined,
				}),
				OPTIONS,
			),
	};
}

function toPlace(location: Location): Place {
	const { workspace, repo, ref, path, folder } = location;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const hasPath = path !== undefined;
	return {
		site: "Bitbucket",
		title: `${workspace}/${repo}`,
		homeAddress: addressOf({ workspace, repo, ref }),
		address: addressOf(location),
		path,
		folder,
		ref,
		limitsFiles: true,
		fileRequests: (version = ref) => [
			{
				url: `${API}/${workspace}/${repo}/src/${encodeURIComponent(version ?? "HEAD")}/${encodePath(path ?? "")}`,
			},
		],
		webUrl: (version = ref) =>
			`https://bitbucket.org/${workspace}/${repo}/src/${encodeURIComponent(version ?? "HEAD")}${suffix}`,
		listFiles: async () => await listFiles(location),
		listVersions: hasPath
			? async (page, from) => await readCommits(location, page, PER_PAGE, from)
			: undefined,
		findVersion: hasPath ? async (version) => await findVersion(location, version) : undefined,
		findVersionAt: hasPath
			? async (date) =>
					await findVersionByDate(async (page) => await readCommits(location, page, PER_PAGE), date)
			: undefined,
		listRefs: async (page) => await listRefs(location, page),
	};
}

export const bitbucket: Source = ({ host, segments }) => {
	if (!HOSTS.has(host)) {
		return undefined;
	}
	const [workspace = "", repoName = "", ...rest] = segments.map(decodeSegment);
	const repo = repoName.replace(/\.git$/iu, "");
	if (NAME.test(workspace) && repo === "") {
		return toOwner(workspace);
	}
	if (!NAME.test(workspace) || !NAME.test(repo)) {
		return "incomplete";
	}
	const [route = "", name, ...target] = rest;
	const hasRef = ROUTES.has(route) && name !== undefined;
	return toPlace({
		workspace,
		repo,
		ref: hasRef && name !== "HEAD" ? name : undefined,
		...splitTarget(hasRef ? target : rest),
	});
};
