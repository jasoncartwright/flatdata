import { isDataFile } from "../data/format.ts";
import { readList } from "./api.ts";
import type { DataFile, FileList, Place, Source, VersionPage } from "./source.ts";
import { decodeSegment, encodePath, splitTarget } from "./source.ts";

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
	committed_date?: string;
	created_at: string;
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
	return `${base}/-/${path === undefined ? "tree" : "blob"}/${encodeURIComponent(ref ?? "HEAD")}${suffix}`;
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
			hasMore: Boolean(response.headers.get("x-next-page")),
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

async function listVersions(location: Location, page: number): Promise<VersionPage> {
	const url = apiUrl(location, "commits", {
		path: location.path,
		ref_name: location.ref,
		per_page: String(PER_PAGE),
		page: String(page),
	});
	return await readList(url, (commits: Array<CommitResponse>, response) => ({
		versions: commits.map(({ id, title, committed_date: committed, created_at: created }) => ({
			id,
			date: committed ?? created,
			message: title,
		})),
		hasMore: Boolean(response.headers.get("x-next-page")),
	}));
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
		fileUrl: (version) =>
			apiUrl(location, `files/${encodeURIComponent(path ?? "")}/raw`, {
				ref: version ?? ref ?? "HEAD",
			}),
		webUrl: (version) => {
			const target = path ?? folder;
			const suffix = target === undefined ? "" : `/${encodePath(target)}`;
			const route = path === undefined ? "tree" : "blob";
			return `https://${host}/${encodePath(project)}/-/${route}/${encodePath(version ?? ref ?? "HEAD")}${suffix}`;
		},
		listFiles: async () => await listFiles(location),
		listVersions:
			path === undefined ? undefined : async (page) => await listVersions(location, page),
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
	if (group === undefined || project === undefined) {
		return "incomplete";
	}
	return toPlace({ host, project: `${group}/${project}`, ...splitTarget(target) });
};
