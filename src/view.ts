/** How a file is being looked at. All of it lives in the query string, so links reopen it. */
import type { ChangeKind } from "./data/compare.ts";
import { formatOf } from "./data/format.ts";
import type { DataFormat } from "./data/format.ts";
import type { Reading } from "./data/protocol.ts";
import { isLocal } from "./sources/local.ts";

export interface Sort {
	column: string;
	descending: boolean;
}

export interface View {
	/** The version to show. Absent means the latest. */
	version?: string;
	/** Which file to open, for a zip file that holds several. */
	zipFile?: string;
	/** Which list or sheet to show, for files that hold several. */
	tab?: string;
	/** Shows every row of a spreadsheet as it is, rather than the table found in it. */
	isWholeSheet?: boolean;
	sort?: Sort;
	/** The column kept in sight. Absent means the usual one, and empty means none. */
	pinned?: string;
	/**
	 * Shows a map, using these columns: "lat,lng", or one that holds both. Empty works them out, and
	 * absent means no map.
	 */
	map?: string;
	/** The columns whose links are shown as pictures. */
	pictures?: Array<string>;
	/** The only columns to show. Absent means all of them. */
	columns?: Array<string>;
	/** Words to find in any column. */
	search?: string;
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
	"zipFile",
	"tab",
	"wholeSheet",
	"q",
	"sort",
	"stickyColumnName",
	"map",
	"pictures",
	"showColumns",
	"filters",
	"filename",
	"compare",
	"matchBy",
	"changes",
] as const;

const KINDS: ReadonlyArray<ChangeKind> = ["added", "removed", "changed"];
const VERSION = /^[a-f\d]{7,64}$/iu;

/** Separates a file's address from its own query, so that what follows a real ? is the page's. */
const OWN_QUERY = "%3F";

/**
 * Many sites have a search of their own that uses q. An address that doesn't name a data file, such
 * as example.com/search?q=bread, keeps it unless the page has marked where the file's query ends.
 */
export function isPageSearch(pathname: string): boolean {
	return (
		isLocal(pathname) ||
		formatOf(pathname) !== undefined ||
		pathname.toUpperCase().includes(OWN_QUERY)
	);
}

function decode(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** Reads column names with commas between them. A comma inside a name is encoded once more. */
export function splitNames(text: string): Array<string> {
	return text
		.split(",")
		.filter((name) => name !== "")
		.map(decode);
}

export function joinNames(names: Array<string>): string {
	return names.map((name) => name.replaceAll("%", "%25").replaceAll(",", "%2C")).join(",");
}

export function parseView(search: string, pathname = ""): View {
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
	const zipFile = params.get("zipFile");
	if (zipFile) {
		view.zipFile = zipFile;
	}
	const tab = params.get("tab");
	if (tab) {
		view.tab = tab;
	}
	if (params.get("wholeSheet") === "true") {
		view.isWholeSheet = true;
	}
	const pinned = params.get("stickyColumnName");
	if (pinned !== null) {
		view.pinned = pinned;
	}
	const map = params.get("map");
	if (map !== null) {
		view.map = map;
	}
	const pictures = splitNames(params.get("pictures") ?? "");
	if (pictures.length > 0) {
		view.pictures = pictures;
	}
	const columns = splitNames(params.get("showColumns") ?? "");
	if (columns.length > 0) {
		view.columns = columns;
	}
	const words = params.get("q")?.trim();
	if (words && isPageSearch(pathname)) {
		view.search = words;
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
	if (view.zipFile !== undefined) {
		params.set("zipFile", view.zipFile);
	}
	if (view.tab !== undefined) {
		params.set("tab", view.tab);
	}
	if (view.isWholeSheet) {
		params.set("wholeSheet", "true");
	}
	if (view.search) {
		params.set("q", view.search);
	}
	if (view.sort) {
		params.set("sort", `${view.sort.column},${view.sort.descending ? "desc" : "asc"}`);
	}
	if (view.pinned !== undefined) {
		params.set("stickyColumnName", view.pinned);
	}
	if (view.map !== undefined) {
		params.set("map", view.map);
	}
	if (view.pictures) {
		params.set("pictures", joinNames(view.pictures));
	}
	if (view.columns) {
		params.set("showColumns", joinNames(view.columns));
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

/** The row that the end of an address points to. */
export interface RowLink {
	/** Counts from 1, in the order shown. */
	line: number;
	/** Whether the whole row is open, rather than only marked in the table. */
	isOpen: boolean;
}

/** Reads which row an address points to: #L19 marks row 19, and #L19-open opens it. */
export function parseRowLink(hash: string): RowLink | undefined {
	const { line, open } = /^#L(?<line>\d{1,9})(?<open>-open)?$/iu.exec(hash)?.groups ?? {};
	return Number(line) > 0 ? { line: Number(line), isOpen: open !== undefined } : undefined;
}

export function rowHash(line?: number, isOpen = false): string {
	return line === undefined ? "" : `#L${String(line)}${isOpen ? "-open" : ""}`;
}

export function readingFor(
	format: DataFormat | undefined,
	{ isWholeSheet, zipFile }: View,
): Reading {
	return { format, isWholeSheet, zipFile };
}

/** The address of a file as it is being looked at. */
export function viewAddress(address: string, view: View): string {
	const marker = view.search && !isPageSearch(address) ? OWN_QUERY : "";
	return address + marker + viewQuery(view);
}
