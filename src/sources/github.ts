import { isDataFile } from "../data/format.ts";
import type { FileRequest } from "../data/protocol.ts";
import { readList } from "./api.ts";
import { readFlatCommit } from "./flat.ts";
import type {
	Access,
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
import { decodeSegment, encodePath, FLAT_TOPIC, splitTarget } from "./source.ts";
import { authorise } from "./tokens.ts";

const HOSTS = new Set(["github.com", "www.github.com", "flatgithub.com", "www.flatgithub.com"]);
const RAW_HOST = "raw.githubusercontent.com";
const API = "https://api.github.com";
const ROUTES = new Set(["blob", "raw", "tree", "blame", "commits", "edit"]);
const OWNER = /^[a-z\d][\w-]{0,99}$/iu;
const REPO = /^(?!\.{1,2}$)[\w.-]{1,100}$/u;
const PER_PAGE = 100;
const ACCESS: Access = {
	host: "github.com",
	createUrl: `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
		name: "Flat Data",
		description: "Lets flatdata.app read data files",
		contents: "read",
	}).toString()}`,
	advice:
		"Under Repository access, choose only the repositories you want to open. The Contents permission is already set to read-only.",
};

interface TreeResponse {
	tree: Array<{ path?: string; type?: string; size?: number }>;
	truncated: boolean;
}

interface CommitResponse {
	sha: string;
	commit: { message: string; committer: { date?: string } | null };
}

interface RefResponse {
	name: string;
}

interface RepositoryResponse {
	name: string;
	description: string | null;
	topics?: Array<string>;
}

interface Location {
	owner: string;
	repo: string;
	/** Branch, tag or commit named in the address. Absent means the default branch. */
	ref?: string;
	path?: string;
	folder?: string;
}

/** Takes the ref off the front of a path: main, or refs/heads/main. */
function takeRef(segments: Array<string>): { ref?: string; rest: Array<string> } {
	const isFull = segments[0] === "refs" && (segments[1] === "heads" || segments[1] === "tags");
	const [ref, ...rest] = isFull ? segments.slice(2) : segments;
	return { ref: ref === "HEAD" ? undefined : ref, rest };
}

function addressOf({ owner, repo, ref, path, folder }: Location): string {
	const base = `/github.com/${owner}/${repo}`;
	const target = path ?? folder;
	// A folder that shares a name with one of GitHub's own routes needs the ref spelled out.
	const isAmbiguous = ROUTES.has(target?.split("/", 1)[0] ?? "");
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	if (ref === undefined && !isAmbiguous) {
		return base + suffix;
	}
	return `${base}/${path === undefined ? "tree" : "blob"}/${encodeURIComponent(ref ?? "HEAD")}${suffix}`;
}

async function listFiles(location: Location): Promise<FileList> {
	const { owner, repo, ref } = location;
	const url = `${API}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(ref ?? "HEAD")}?recursive=1`;
	return await readList(url, ({ tree, truncated }: TreeResponse) => {
		const files: Array<DataFile> = [];
		for (const { path, type, size } of tree) {
			if (type === "blob" && path !== undefined && isDataFile(path)) {
				files.push({ path, size, address: addressOf({ owner, repo, ref, path }) });
			}
		}
		return { files, isPartial: truncated };
	});
}

function hasNextPage(response: Response): boolean {
	return response.headers.get("link")?.includes('rel="next"') ?? false;
}

function lastPageIn(response: Response): number | undefined {
	const last = /[?&]page=(?<page>\d+)[^>]*>; rel="last"/u.exec(response.headers.get("link") ?? "");
	return last?.groups?.page === undefined ? undefined : Number(last.groups.page);
}

async function readCommits(
	{ owner, repo, path = "" }: Location,
	query: Record<string, string>,
): Promise<VersionPage> {
	const params = new URLSearchParams({ path, ...query });
	const url = `${API}/repos/${owner}/${repo}/commits?${params.toString()}`;
	return await readList(url, (commits: Array<CommitResponse>, response) => ({
		versions: commits.map(({ sha, commit }): Version => ({
			id: sha,
			date: commit.committer?.date ?? "",
			message: commit.message.split("\n", 1)[0] ?? "",
			...readFlatCommit(commit.message, path),
		})),
		hasMore: hasNextPage(response),
		lastPage: lastPageIn(response),
	}));
}

async function listVersions(
	location: Location,
	page: number,
	from = location.ref,
): Promise<VersionPage> {
	return await readCommits(location, {
		per_page: String(PER_PAGE),
		page: String(page),
		...(from === undefined ? null : { sha: from }),
	});
}

async function findVersion(location: Location, version = location.ref): Promise<Neighbours> {
	const { versions } = await readCommits(location, {
		per_page: "2",
		...(version === undefined ? null : { sha: version }),
	});
	return { current: versions[0], previous: versions[1] };
}

async function findVersionAt(location: Location, date: string): Promise<Version | undefined> {
	const { versions } = await readCommits(location, {
		per_page: "1",
		until: date,
		...(location.ref === undefined ? null : { sha: location.ref }),
	});
	return versions[0];
}

async function listRefs(location: Location, page: number): Promise<RefPage> {
	const { owner, repo } = location;
	const read = async (kind: Ref["kind"], list: string): Promise<RefPage> =>
		await readList(
			`${API}/repos/${owner}/${repo}/${list}?per_page=${String(PER_PAGE)}&page=${String(page)}`,
			(refs: Array<RefResponse>, response) => ({
				refs: refs.map(({ name }) => ({
					name,
					kind,
					address: addressOf({ ...location, ref: name }),
				})),
				hasMore: hasNextPage(response),
			}),
		);
	const [branches, tags] = await Promise.all([read("Branch", "branches"), read("Tag", "tags")]);
	return { refs: [...branches.refs, ...tags.refs], hasMore: branches.hasMore || tags.hasMore };
}

function toOwner(owner: string): Owner {
	return {
		site: "GitHub",
		title: owner,
		address: `/github.com/${owner}`,
		webUrl: `https://github.com/${owner}`,
		access: ACCESS,
		listRepositories: async (page): Promise<RepositoryPage> =>
			await readList(
				`${API}/users/${owner}/repos?sort=pushed&per_page=${String(PER_PAGE)}&page=${String(page)}`,
				(repositories: Array<RepositoryResponse>, response) => ({
					repositories: repositories.map(({ name, description, topics }) => ({
						name,
						about: description ?? "",
						address: addressOf({ owner, repo: name }),
						isTagged: topics?.includes(FLAT_TOPIC) ?? false,
					})),
					hasMore: hasNextPage(response),
				}),
			),
	};
}

/** Only the API can open private files, but it counts towards a limit, so it comes second. */
function fileRequests(
	{ owner, repo, ref, path = "" }: Location,
	version = ref,
): Array<FileRequest> {
	const raw = {
		url: `https://${RAW_HOST}/${owner}/${repo}/${encodePath(version ?? "HEAD")}/${encodePath(path)}`,
	};
	const query = version === undefined ? "" : `?ref=${encodeURIComponent(version)}`;
	const url = `${API}/repos/${owner}/${repo}/contents/${encodePath(path)}${query}`;
	const headers = authorise(url);
	return headers
		? [raw, { url, headers: { ...headers, Accept: "application/vnd.github.raw+json" } }]
		: [raw];
}

function toPlace(location: Location): Place {
	const { owner, repo, ref, path, folder } = location;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	return {
		site: "GitHub",
		title: `${owner}/${repo}`,
		homeAddress: addressOf({ owner, repo, ref }),
		address: addressOf(location),
		path,
		folder,
		ref,
		access: ACCESS,
		fileRequests: (version) => fileRequests(location, version),
		webUrl: (version) => {
			const shown = version ?? ref;
			const base = `https://github.com/${owner}/${repo}`;
			if (shown === undefined && target === undefined) {
				return base;
			}
			return `${base}/${path === undefined ? "tree" : "blob"}/${encodePath(shown ?? "HEAD")}${suffix}`;
		},
		listFiles: async () => await listFiles(location),
		listVersions:
			path === undefined
				? undefined
				: async (page, from) => await listVersions(location, page, from),
		findVersion:
			path === undefined ? undefined : async (version) => await findVersion(location, version),
		findVersionAt:
			path === undefined ? undefined : async (date) => await findVersionAt(location, date),
		listRefs: async (page) => await listRefs(location, page),
	};
}

export const github: Source = ({ host, segments, query }) => {
	const isRaw = host === RAW_HOST;
	if (!isRaw && !HOSTS.has(host)) {
		return undefined;
	}
	const [owner = "", repoName = "", ...rest] = segments.map(decodeSegment);
	const repo = repoName.replace(/\.git$/iu, "");
	if (!isRaw && OWNER.test(owner) && repo === "") {
		return toOwner(owner);
	}
	if (!OWNER.test(owner) || !REPO.test(repo)) {
		return "incomplete";
	}

	const hasRef = isRaw || (ROUTES.has(rest[0] ?? "") && rest.length > 1);
	const { ref, rest: target } = hasRef
		? takeRef(isRaw ? rest : rest.slice(1))
		: { ref: undefined, rest };
	const found = splitTarget(target);
	// flatgithub.com put the file in ?filename= instead of in the path.
	const filename = new URLSearchParams(query).get("filename");
	const place = found.path === undefined && filename ? { path: filename } : found;
	return toPlace({ owner, repo, ref, ...place });
};
