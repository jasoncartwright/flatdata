import { isDataFile } from "../data/format.ts";
import { ListError, readList } from "./api.ts";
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
import { readFlatCommit } from "./flat.ts";
import { decodeSegment, encodePath, FLAT_TOPIC, protectPath, splitTarget } from "./source.ts";
import { authorise } from "./tokens.ts";

const HOST = "gitlab.com";
const ROUTES = new Set(["blob", "raw", "tree", "blame", "commits", "edit"]);
const PER_PAGE = 100;
/** GitLab lists files 100 at a time, so very large projects are cut short. */
const MAX_FILE_PAGES = 20;

interface TreeEntry {
	path: string;
	type: string;
}

interface CommitResponse {
	id: string;
	title: string;
	message?: string;
	committed_date?: string;
	created_at: string;
}

interface RefResponse {
	name: string;
}

interface ProjectResponse {
	name: string;
	path_with_namespace: string;
	description: string | null;
	topics?: Array<string>;
}

interface Location {
	host: string;
	project: string;
	ref?: string;
	path?: string;
	folder?: string;
}

function addressOf({ host, project, ref, path, folder }: Location): string {
	const target = path ?? folder;
	const base = `/${host}/${encodePath(project)}`;
	if (target === undefined && ref === undefined) {
		// Other GitLab servers are only recognised by the /-/ in the address.
		return host === HOST && project.split("/").length === 2 ? base : `${base}/-/tree/HEAD`;
	}
	const suffix = target === undefined ? "" : `/${encodePath(target)}`;
	const route = path === undefined ? "tree" : "blob";
	return protectPath(`${base}/-/${route}/${encodeURIComponent(ref ?? "HEAD")}${suffix}`);
}

function apiUrl(
	{ host, project }: Location,
	path: string,
	query: Record<string, string | undefined>,
): string {
	const params = new URLSearchParams();
	for (const [name, value] of Object.entries(query)) {
		if (value !== undefined) {
			params.set(name, value);
		}
	}
	return `https://${host}/api/v4/projects/${encodeURIComponent(project)}/repository/${path}?${params.toString()}`;
}

async function listFiles(location: Location): Promise<FileList> {
	const { host, project, ref } = location;
	const files: Array<DataFile> = [];
	for (let page = 1; page <= MAX_FILE_PAGES; page += 1) {
		const url = apiUrl(location, "tree", {
			recursive: "true",
			per_page: String(PER_PAGE),
			page: String(page),
			ref,
		});
		// Smaller projects fit on the first page, so asking for them all at once would be wasteful.
		const { paths, hasMore } = await readList(url, (entries: Array<TreeEntry>, response) => ({
			paths: entries.flatMap(({ type, path }) =>
				type === "blob" && isDataFile(path) ? [path] : [],
			),
			hasMore: hasNextPage(response),
		}));
		files.push(
			...paths.map((path) => ({ path, address: addressOf({ host, project, ref, path }) })),
		);
		if (!hasMore) {
			return { files, isPartial: false };
		}
	}
	return { files, isPartial: true };
}

function hasNextPage(response: Response): boolean {
	return Boolean(response.headers.get("x-next-page"));
}

async function readCommits(
	location: Location,
	version: string | undefined,
	count: number,
	page: number,
	until?: string,
): Promise<VersionPage> {
	const { path = "" } = location;
	const url = apiUrl(location, "commits", {
		path,
		ref_name: version,
		until,
		per_page: String(count),
		page: String(page),
	});
	return await readList(url, (commits: Array<CommitResponse>, response) => ({
		versions: commits.map(
			({ id, title, message, committed_date: committed, created_at: created }): Version => ({
				id,
				date: committed ?? created,
				message: title,
				...readFlatCommit(message ?? "", path),
			}),
		),
		hasMore: hasNextPage(response),
	}));
}

async function findVersion(location: Location, version = location.ref): Promise<Neighbours> {
	const { versions } = await readCommits(location, version, 2, 1);
	return { current: versions[0], previous: versions[1] };
}

async function findVersionAt(location: Location, date: string): Promise<Version | undefined> {
	const { versions } = await readCommits(location, location.ref, 1, 1, date);
	return versions[0];
}

async function listRefs(location: Location, page: number): Promise<RefPage> {
	const read = async (kind: Ref["kind"], list: string): Promise<RefPage> => {
		const url = apiUrl(location, list, { per_page: String(PER_PAGE), page: String(page) });
		return await readList(url, (refs: Array<RefResponse>, response) => ({
			refs: refs.map(({ name }) => ({
				name,
				kind,
				address: addressOf({ ...location, ref: name }),
			})),
			hasMore: hasNextPage(response),
		}));
	};
	const [branches, tags] = await Promise.all([read("Branch", "branches"), read("Tag", "tags")]);
	return { refs: [...branches.refs, ...tags.refs], hasMore: branches.hasMore || tags.hasMore };
}

function accessTo(host: string): Access {
	const query = new URLSearchParams({ name: "Flat Data", scopes: "read_api" });
	return {
		host,
		createUrl: `https://${host}/-/user_settings/personal_access_tokens?${query.toString()}`,
		advice:
			"The read_api scope is already chosen. It lets Flat Data read, and never change, anything.",
	};
}

function toOwner(host: string, name: string): Owner {
	const read = async (kind: "groups" | "users", page: number): Promise<RepositoryPage> => {
		const url = `https://${host}/api/v4/${kind}/${encodeURIComponent(name)}/projects?order_by=last_activity_at&per_page=${String(PER_PAGE)}&page=${String(page)}`;
		return await readList(url, (projects: Array<ProjectResponse>, response) => ({
			repositories: projects.map(
				({ name: title, path_with_namespace: project, description, topics }) => ({
					name: title,
					about: description ?? "",
					address: addressOf({ host, project }),
					isTagged: topics?.includes(FLAT_TOPIC) ?? false,
				}),
			),
			hasMore: hasNextPage(response),
		}));
	};
	return {
		site: "GitLab",
		title: name,
		address: `/${host}/${encodePath(name)}`,
		webUrl: `https://${host}/${encodePath(name)}`,
		access: accessTo(host),
		listRepositories: async (page) => {
			try {
				return await read("groups", page);
			} catch (error) {
				// The address doesn't say whether it is a group or a person.
				if (error instanceof ListError && error.code === "not_found") {
					return await read("users", page);
				}
				throw error;
			}
		},
	};
}

function toPlace(location: Location): Place {
	const { host, project, ref, path, folder } = location;
	return {
		site: host === HOST ? "GitLab" : host,
		title: project,
		homeAddress: addressOf({ host, project, ref }),
		address: addressOf(location),
		path,
		folder,
		ref,
		access: accessTo(host),
		fileRequests: (version) => {
			const url = apiUrl(location, `files/${encodeURIComponent(path ?? "")}/raw`, {
				ref: version ?? ref ?? "HEAD",
			});
			return [{ url, headers: authorise(url) }];
		},
		webUrl: (version) => {
			const target = path ?? folder;
			const suffix = target === undefined ? "" : `/${encodePath(target)}`;
			const route = path === undefined ? "tree" : "blob";
			return `https://${host}/${encodePath(project)}/-/${route}/${encodePath(version ?? ref ?? "HEAD")}${suffix}`;
		},
		listFiles: async () => await listFiles(location),
		listVersions:
			path === undefined
				? undefined
				: async (page, from) => await readCommits(location, from ?? ref, PER_PAGE, page),
		findVersion:
			path === undefined ? undefined : async (version) => await findVersion(location, version),
		findVersionAt:
			path === undefined ? undefined : async (date) => await findVersionAt(location, date),
		listRefs: async (page) => await listRefs(location, page),
	};
}

export const gitlab: Source = ({ host, segments }) => {
	const parts = segments.map(decodeSegment);
	// Every GitLab server puts /-/ between the project and the rest, so any of them can be read.
	const divider = parts.indexOf("-");
	const isFullAddress = divider >= 2 && ROUTES.has(parts[divider + 1] ?? "");
	if (isFullAddress) {
		const [ref, ...target] = parts.slice(divider + 2);
		return toPlace({
			host,
			project: parts.slice(0, divider).join("/"),
			ref: ref === "HEAD" ? undefined : ref,
			...splitTarget(target),
		});
	}
	if (host !== HOST || parts[0] === "api") {
		return undefined;
	}
	const [group, project, ...target] = parts;
	if (group === undefined) {
		return "incomplete";
	}
	if (project === undefined) {
		return toOwner(host, group);
	}
	return toPlace({ host, project: `${group}/${project}`, ...splitTarget(target) });
};
