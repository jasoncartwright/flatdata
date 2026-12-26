/** How a file is being looked at. All of it lives in the query string, so links reopen it. */
import type { ChangeKind } from "./data/compare.ts";

export interface Sort {
	column: string;
	descending: boolean;
}

export interface View {
	/** The version to show. Absent means the latest. */
	version?: string;
	/** Which list to show, for JSON files that hold several. */
	tab?: string;
	sort?: Sort;
	/** The column kept in sight. Absent means the first, and empty means none. */
	pinned?: string;
	filters: Record<string, string>;
	/** The version to show changes since: PREVIOUS, or the ID of any other. */
	compare?: string;
	/** The column that says which row is which in both versions. Empty compares whole rows. */
	matchBy?: string;
	/** Shows only rows that changed in this way. */
	only?: ChangeKind;
}

/** Compares with whichever version came before the one shown. */
export const PREVIOUS = "previous";

/** Those flatgithub.com had keep the names it used, so its old links work. */
export const VIEW_PARAMS = [
	"sha",
	"tab",
	"sort",
	"stickyColumnName",
	"filters",
	"filename",
	"compare",
	"matchBy",
	"changes",
] as const;

const KINDS: ReadonlyArray<ChangeKind> = ["added", "removed", "changed"];
const VERSION = /^[a-f\d]{7,64}$/iu;

function decode(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

export function parseView(search: string): View {
	const params = new URLSearchParams(search);
	const view: View = { filters: {} };

	const version = params.get("sha");
	if (version !== null && VERSION.test(version)) {
		view.version = version;
	}
	const compare = params.get("compare");
	if (compare !== null && (compare === PREVIOUS || VERSION.test(compare))) {
		view.compare = compare;
		view.matchBy = params.get("matchBy") ?? undefined;
		view.only = KINDS.find((kind) => kind === params.get("changes"));
	}
	const tab = params.get("tab");
	if (tab) {
		view.tab = tab;
	}
	const pinned = params.get("stickyColumnName");
	if (pinned !== null) {
		view.pinned = pinned;
	}
	const sort = /^(?<column>.+),(?<direction>asc|desc)$/su.exec(params.get("sort") ?? "")?.groups;
	if (sort?.column !== undefined) {
		view.sort = { column: sort.column, descending: sort.direction === "desc" };
	}
	for (const pair of (params.get("filters") ?? "").split("&")) {
		const at = pair.indexOf("=");
		const value = decode(pair.slice(at + 1));
		if (at > 0 && value !== "") {
			view.filters[decode(pair.slice(0, at))] = value;
		}
	}
	return view;
}

function escapeFilterPart(text: string): string {
	return text.replaceAll("%", "%25").replaceAll("&", "%26").replaceAll("=", "%3D");
}

export function viewQuery(view: View): string {
	const params = new URLSearchParams();
	if (view.version !== undefined) {
		params.set("sha", view.version);
	}
	if (view.compare !== undefined) {
		params.set("compare", view.compare);
		if (view.matchBy !== undefined) {
			params.set("matchBy", view.matchBy);
		}
		if (view.only !== undefined) {
			params.set("changes", view.only);
		}
	}
	if (view.tab !== undefined) {
		params.set("tab", view.tab);
	}
	if (view.sort) {
		params.set("sort", `${view.sort.column},${view.sort.descending ? "desc" : "asc"}`);
	}
	if (view.pinned !== undefined) {
		params.set("stickyColumnName", view.pinned);
	}
	const filters = Object.entries(view.filters)
		.filter(([, value]) => value !== "")
		.map(([column, value]) => `${escapeFilterPart(column)}=${escapeFilterPart(value)}`)
		.join("&");
	if (filters !== "") {
		params.set("filters", filters);
	}
	const query = params.toString();
	return query === "" ? "" : `?${query}`;
}
