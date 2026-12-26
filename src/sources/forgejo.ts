/** Codeberg, and any other site that runs Forgejo or Gitea. */
import { isDataFile } from "../data/format.ts";
import type { ReadOptions } from "./api.ts";
import { readList } from "./api.ts";
import { findVersionByDate } from "./find-version.ts";
import { readFlatCommit } from "./flat.ts";
import type {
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

/** Sites known to run it. Any other is recognised by the way its addresses name a branch. */
const SITES = new Map([
	["codeberg.org", "Codeberg"],
	["gitea.com", "Gitea"],
]);
const ROUTES = new Set(["src", "raw", "media", "blame", "commits"]);
const KINDS = new Set(["branch", "tag", "commit"]);
const NAME = /^(?!\.{1,2}$)[\w.-]{1,100}$/u;
/** The most it lists at once. */
const PER_PAGE = 50;
const FILES_PER_PAGE = 1000;
const MAX_FILE_PAGES = 20;
const OPTIONS: ReadOptions = { isPublicOnly: true };

interface TreeResponse {
	tree: Array<{ path: string; type: string; size?: number }> | null;
	total_count?: number;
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
	description?: string;
	topics?: Array<string> | null;
}

interface Location {
	host: string;
	owner: string;
	repo: string;
	/** What the address names. Absent means the default branch. */
	ref?: { kind: string; name: string };
	path?: string;
	folder?: string;
}

function addressOf({ host, owner, repo, ref, path, folder }: Location): string {
	const base = `/${host}/${owner}/${repo}`;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const [first = "", second = ""] = target?.split("/") ?? [];
	const isAmbiguous = ROUTES.has(first) && KINDS.has(second);
	if (ref === undefined && SITES.has(host) && !isAmbiguous) {
		return protectPath(base + suffix);
	}
	const { kind, name } = ref ?? { kind: "commit", name: "HEAD" };
	return protectPath(`${base}/src/${kind}/${encodeURIComponent(name)}${suffix}`);
}

function apiUrl({ host, owner, repo }: Location, path: string, query: Record<string, string>) {
	const params = new URLSearchParams(query).toString();
	return `https://${host}/api/v1/repos/${owner}/${repo}/${path}?${params}`;
}

function totalIn(response: Response): number | undefined {
	const total = response.headers.get("x-total-count");
	return total === null ? undefined : Number(total);
}

/** Whether there is another page, from the total when the site gives one. */
function hasMoreAfter(page: number, count: number, response: Response): boolean {
	const total = totalIn(response);
	return total === undefined ? count === PER_PAGE : page * PER_PAGE < total;
}

async function listFiles(location: Location): Promise<FileList> {
	const { ref } = location;
	const read = async (page: number): Promise<FileList & { count: number; total: number }> => {
		const url = apiUrl(location, `git/trees/${encodeURIComponent(ref?.name ?? "HEAD")}`, {
			recursive: "true",
			per_page: String(FILES_PER_PAGE),
			page: String(page),
		});
		return await readList(
			url,
			({ tree, total_count: total }: TreeResponse) => {
				const entries = tree ?? [];
				const files = entries.filter(({ type, path }) => type === "blob" && isDataFile(path));
				return {
					files: files.map(({ path, size }) => ({
						path,
						size,
						address: addressOf({ ...location, path, folder: undefined }),
					})),
					isPartial: false,
					count: entries.length,
					total: total ?? entries.length,
				};
			},
			OPTIONS,
		);
	};
	const first = await read(1);
	const pages = first.count === 0 ? 1 : Math.ceil(first.total / first.count);
	const rest = await Promise.all(
		Array.from(
			{ length: Math.min(pages, MAX_FILE_PAGES) - 1 },
			async (_, index) => await read(index + 2),
		),
	);
	return {
		files: [first, ...rest].flatMap(({ files }) => files),
		isPartial: pages > MAX_FILE_PAGES,
	};
}

async function readCommits(
	location: Location,
	page: number,
	count: number,
	from = location.ref?.name,
): Promise<VersionPage> {
	const { path = "" } = location;
	const url = apiUrl(location, "commits", {
		path,
		limit: String(count),
		page: String(page),
		...(from === undefined ? null : { sha: from }),
		// These are slow to work out and aren't shown.
		stat: "false",
		verification: "false",
		files: "false",
	});
	return await readList(
		url,
		(commits: Array<CommitResponse>, response) => {
			const total = totalIn(response);
			return {
				versions: commits.map(({ sha, commit }): Version => ({
					id: sha,
					date: commit.committer?.date ?? "",
					message: commit.message.split("\n", 1)[0] ?? "",
					...readFlatCommit(commit.message, path),
				})),
				hasMore: hasMoreAfter(page, commits.length, response),
				lastPage: total === undefined ? undefined : Math.max(1, Math.ceil(total / count)),
			};
		},
		OPTIONS,
	);
}

async function findVersion(location: Location, version?: string): Promise<Neighbours> {
	const { versions } = await readCommits(location, 1, 2, version);
	return { current: versions[0], previous: versions[1] };
}

async function listRefs(location: Location, page: number): Promise<RefPage> {
	const read = async (kind: Ref["kind"], list: string): Promise<RefPage> =>
		await readList(
			apiUrl(location, list, { limit: String(PER_PAGE), page: String(page) }),
			(refs: Array<RefResponse> | null, response) => ({
				refs: (refs ?? []).map(({ name }) => ({
					name,
					kind,
					address: addressOf({ ...location, ref: { kind: kind.toLowerCase(), name } }),
				})),
				hasMore: hasMoreAfter(page, refs?.length ?? 0, response),
			}),
			OPTIONS,
		);
	const [branches, tags] = await Promise.all([read("Branch", "branches"), read("Tag", "tags")]);
	return { refs: [...branches.refs, ...tags.refs], hasMore: branches.hasMore || tags.hasMore };
}

function toOwner(host: string, site: string, owner: string): Owner {
	return {
		site,
		title: owner,
		address: `/${host}/${owner}`,
		webUrl: `https://${host}/${owner}`,
		listRepositories: async (page): Promise<RepositoryPage> =>
			await readList(
				`https://${host}/api/v1/users/${owner}/repos?limit=${String(PER_PAGE)}&page=${String(page)}`,
				(repositories: Array<RepositoryResponse>, response) => ({
					repositories: repositories.map(({ name, description, topics }) => ({
						name,
						about: description ?? "",
						address: addressOf({ host, owner, repo: name }),
						isTagged: topics?.includes(FLAT_TOPIC) ?? false,
					})),
					hasMore: hasMoreAfter(page, repositories.length, response),
				}),
				OPTIONS,
			),
	};
}

function toPlace(location: Location): Place {
	const { host, owner, repo, ref, path, folder } = location;
	const target = path ?? folder;
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const hasPath = path !== undefined;
	return {
		site: SITES.get(host) ?? host,
		title: `${owner}/${repo}`,
		homeAddress: addressOf({ host, owner, repo, ref }),
		address: addressOf(location),
		path,
		folder,
		ref: ref?.name,
		// Unlike /raw/, this also gives files that are kept in Git LFS.
		fileRequests: (version) => {
			const query: Record<string, string> = {};
			const shown = version ?? ref?.name;
			if (shown !== undefined) {
				query.ref = shown;
			}
			return [{ url: apiUrl(location, `media/${encodePath(path ?? "")}`, query) }];
		},
		webUrl: (version) => {
			const base = `https://${host}/${owner}/${repo}`;
			if (version !== undefined) {
				return `${base}/src/commit/${version}${suffix}`;
			}
			return ref === undefined
				? `${base}/src/HEAD${suffix}`
				: `${base}/src/${ref.kind}/${encodePath(ref.name)}${suffix}`;
		},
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

export const forgejo: Source = ({ host, segments }) => {
	const site = SITES.get(host);
	const [owner = "", repoName = "", ...rest] = segments.map(decodeSegment);
	const repo = repoName.replace(/\.git$/iu, "");
	const [route = "", kind = "", name = "", ...target] = rest;
	const hasRef = ROUTES.has(route) && KINDS.has(kind) && name !== "";
	if (site === undefined && !hasRef) {
		return undefined;
	}
	if (site !== undefined && owner === "api") {
		return undefined;
	}
	if (site !== undefined && NAME.test(owner) && repo === "") {
		return toOwner(host, site, owner);
	}
	if (!NAME.test(owner) || !NAME.test(repo)) {
		return site === undefined ? undefined : "incomplete";
	}
	return toPlace({
		host,
		owner,
		repo,
		ref: hasRef && name !== "HEAD" ? { kind, name } : undefined,
		...splitTarget(hasRef ? target : rest),
	});
};
