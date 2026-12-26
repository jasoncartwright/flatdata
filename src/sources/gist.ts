import { isDataFile } from "../data/format.ts";
import type { ReadOptions } from "./api.ts";
import { hasNextLink, readList } from "./api.ts";
import { GITHUB_ACCESS } from "./github.ts";
import type {
	FileList,
	Neighbours,
	Owner,
	Place,
	RepositoryPage,
	Source,
	Version,
} from "./source.ts";
import { decodeSegment, encodeSegment, protectPath } from "./source.ts";

const HOST = "gist.github.com";
const RAW_HOST = "gist.githubusercontent.com";
const API = "https://api.github.com";
const USER = /^[a-z\d][\w-]{0,99}$/iu;
const GIST = /^(?:[\da-f]{20,40}|\d{1,10})$/u;
const LONG_GIST = /^[\da-f]{20,40}$/u;
const REVISION = /^[\da-f]{40}$/u;
const SHORT_ID = 7;
const PER_PAGE = 100;
const MAX_VERSION_PAGES = 10;
/** Only the first files are listed. GitHub leaves the rest out. */
const MAX_FILES = 300;
const OPTIONS: ReadOptions = { thing: "Gist" };

interface GistResponse {
	files: Record<string, { filename: string; size?: number }>;
	owner?: { login: string } | null;
}

interface GistSummary extends GistResponse {
	id: string;
	description: string | null;
}

interface CommitResponse {
	version: string;
	committed_at: string;
}

interface Location {
	/** Absent when the address only gives the gist's ID. */
	user?: string;
	id: string;
	/** Absent means the latest. */
	revision?: string;
	path?: string;
}

function addressOf({ user, id, revision, path }: Location): string {
	const parts = [HOST, user, id, revision, path].flatMap((part) =>
		part === undefined ? [] : [encodeSegment(part)],
	);
	return protectPath(`/${parts.join("/")}`);
}

async function listFiles(location: Location): Promise<FileList> {
	const { user, id, revision } = location;
	const url = `${API}/gists/${id}${revision === undefined ? "" : `/${revision}`}`;
	return await readList(
		url,
		({ files, owner }: GistResponse) => {
			const all = Object.values(files);
			return {
				files: all
					.filter(({ filename }) => isDataFile(filename))
					.map(({ filename, size }) => ({
						path: filename,
						size,
						address: addressOf({ user: owner?.login ?? user, id, revision, path: filename }),
					})),
				isPartial: all.length >= MAX_FILES,
			};
		},
		OPTIONS,
	);
}

/** Every version of the whole gist, as GitHub doesn't say which files each one changed. */
async function readVersions({ id }: Location): Promise<Array<Version>> {
	const versions: Array<Version> = [];
	for (let page = 1; page <= MAX_VERSION_PAGES; page += 1) {
		const list = await readList(
			`${API}/gists/${id}/commits?per_page=${String(PER_PAGE)}&page=${String(page)}`,
			(commits: Array<CommitResponse>, response) => ({
				versions: commits.map(({ version, committed_at: date }) => ({
					id: version,
					date,
					message: "",
				})),
				hasMore: hasNextLink(response),
			}),
			OPTIONS,
		);
		versions.push(...list.versions);
		if (!list.hasMore) {
			break;
		}
	}
	return versions;
}

async function readFrom(location: Location, from = location.revision): Promise<Array<Version>> {
	const versions = await readVersions(location);
	const start = from === undefined ? 0 : versions.findIndex(({ id }) => id === from);
	return start === -1 ? [] : versions.slice(start);
}

async function findVersion(location: Location, version?: string): Promise<Neighbours> {
	const [current, previous] = await readFrom(location, version);
	return { current, previous };
}

async function findVersionAt(location: Location, date: string): Promise<Version | undefined> {
	const versions = await readFrom(location);
	return versions.find((version) => Date.parse(version.date) <= Date.parse(date));
}

function toOwner(user: string): Owner {
	return {
		site: "GitHub Gist",
		title: user,
		address: `/${HOST}/${user}`,
		webUrl: `https://${HOST}/${user}`,
		access: GITHUB_ACCESS,
		things: "gists with data files",
		listRepositories: async (page): Promise<RepositoryPage> =>
			await readList(
				`${API}/users/${user}/gists?per_page=${String(PER_PAGE)}&page=${String(page)}`,
				(gists: Array<GistSummary>, response) => ({
					repositories: gists.flatMap(({ id, description, files }) => {
						const names = Object.values(files).map(({ filename }) => filename);
						const [first, ...others] = names.filter(isDataFile);
						return first === undefined
							? []
							: [
									{
										name: [first, ...others].join(", "),
										about: description ?? "",
										address: addressOf({ user, id }),
										isTagged: false,
									},
								];
					}),
					hasMore: hasNextLink(response),
				}),
				OPTIONS,
			),
	};
}

/** Where a file is on the gist's own page. */
function anchorOf(path?: string): string {
	return path === undefined ? "" : `#file-${path.toLowerCase().replaceAll(/[^\w]+/gu, "-")}`;
}

function toPlace(location: Location): Place {
	const { user, id, revision, path } = location;
	const hasPath = path !== undefined;
	return {
		site: "GitHub Gist",
		thing: "gist",
		title: [user, id.slice(0, SHORT_ID)].filter((part) => part !== undefined).join("/"),
		homeAddress: addressOf({ user, id, revision }),
		address: addressOf(location),
		path,
		access: GITHUB_ACCESS,
		fileRequests: (version = revision) => {
			const parts = [user ?? "", id, "raw", version, encodeSegment(path ?? "")];
			const url = parts.filter((part) => part !== undefined).join("/");
			return [{ url: `https://${RAW_HOST}/${url}` }];
		},
		webUrl: (version = revision) => {
			const parts = [HOST, user, id, version].filter((part) => part !== undefined);
			return `https://${parts.join("/")}${anchorOf(path)}`;
		},
		listFiles: async () => await listFiles(location),
		listVersions: hasPath
			? async (page, from) => ({
					versions: page === 1 ? await readFrom(location, from) : [],
					hasMore: false,
					lastPage: 1,
				})
			: undefined,
		findVersion: hasPath ? async (version) => await findVersion(location, version) : undefined,
		findVersionAt: hasPath ? async (date) => await findVersionAt(location, date) : undefined,
	};
}

export const gist: Source = ({ host, segments }) => {
	if (host !== HOST && host !== RAW_HOST) {
		return undefined;
	}
	const parts = segments.map(decodeSegment);
	const [first = "", second = ""] = parts;
	if (LONG_GIST.test(first) && parts.length === 1) {
		return toPlace({ id: first });
	}
	if (!USER.test(first)) {
		return "incomplete";
	}
	if (second === "") {
		return toOwner(first);
	}
	const id = second.replace(/\.git$/iu, "");
	if (!GIST.test(id)) {
		return "invalid";
	}
	// The raw address has /raw/ before the revision, and the gist's own page doesn't.
	const rest = parts.slice(parts[2] === "raw" && parts.length > 3 ? 3 : 2);
	const revision = REVISION.test(rest[0] ?? "") ? rest.shift() : undefined;
	const path = rest.join("/");
	return toPlace({ user: first, id, revision, path: path === "" ? undefined : path });
};
