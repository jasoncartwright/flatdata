/** Messages between the page and the background thread that holds the data. */
import type { Sort } from "../view.ts";
import type { Column } from "./columns.ts";
import type { DataFormat } from "./format.ts";
import type { Cell } from "./tables.ts";

export interface TabInfo {
	name?: string;
	rowCount: number;
	columns: Array<Column>;
}

export interface Arrangement {
	tab: number;
	sort?: Sort;
	filters: Record<string, string>;
}

export type Request =
	| { type: "load"; url: string; format?: DataFormat }
	| { type: "arrange"; version: number; arrangement: Arrangement }
	| { type: "rows"; version: number; block: number; start: number; end: number }
	| { type: "row"; version: number; index: number };

export type LoadErrorCode =
	| "not_found"
	| "blocked"
	| "refused"
	| "too_large"
	| "unreadable"
	| "web_page"
	| "stored_elsewhere";

export type Reply =
	| { type: "progress"; bytes: number }
	| { type: "loaded"; bytes: number; tabs: Array<TabInfo> }
	| { type: "failed"; code: LoadErrorCode; detail?: string }
	| { type: "arranged"; version: number; count: number }
	| { type: "rows"; version: number; block: number; rows: Array<Array<Cell>> }
	| { type: "row"; version: number; index: number; row: Array<Cell> };
