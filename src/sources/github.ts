import { isDataFile } from "../data/format.ts";
import { readList } from "./api.ts";
import type { DataFile, FileList, Place, Source, VersionPage } from "./source.ts";
import { decodeSegment, encodePath, splitTarget } from "./source.ts";

const HOSTS = new Set(["github.com", "www.github.com", "flatgithub.com", "www.flatgithub.com"]);
const RAW_HOST = "raw.githubusercontent.com";
const API = "https://api.github.com";
const ROUTES = new Set(["blob", "raw", "tree", "blame", "commits", "edit"]);
const OWNER = /^[a-z\d][\w-]{0,99}$/iu;
const REPO = /^(?!\.{1,2}$)[\w.-]{1,100}$/u;
const PER_PAGE = 100;

interface TreeResponse {
	tree: Array<{ path?: string; type?: string; size?: number }>;
	truncated: boolean;
}

interface CommitResponse {
	sha: string;
	commit: { message: string; committer: { date?: string } | null };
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

async function listVersions(
	{ owner, repo, ref, path }: Location,
	page: number,
): Promise<VersionPage> {
	const query = new URLSearchParams({
		path: path ?? "",
		per_page: String(PER_PAGE),
		page: String(page),
		...(ref === undefined ? null : { sha: ref }),
	});
	const url = `${API}/repos/${owner}/${repo}/commits?${query.toString()}`;
	return await readList(url, (commits: Array<CommitResponse>, response) => ({
		versions: commits.map(({ sha, commit }) => ({
			id: sha,
			date: commit.committer?.date ?? "",
			message: commit.message.split("\n", 1)[0] ?? "",
		})),
		hasMore: response.headers.get("link")?.includes('rel="next"') ?? false,
	}));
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
		fileUrl: (version) =>
			`https://${RAW_HOST}/${owner}/${repo}/${encodePath(version ?? ref ?? "HEAD")}${suffix}`,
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
			path === undefined ? undefined : async (page) => await listVersions(location, page),
	};
}

export const github: Source = ({ host, segments, query }) => {
	const isRaw = host === RAW_HOST;
	if (!isRaw && !HOSTS.has(host)) {
		return undefined;
	}
	const [owner = "", repoName = "", ...rest] = segments.map(decodeSegment);
	const repo = repoName.replace(/\.git$/iu, "");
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
