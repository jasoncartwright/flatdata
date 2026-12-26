/** Messages between the page and the background thread that holds the data. */
import type { Sort } from "../view.ts";
import type { Bar, Summary } from "./charts.ts";
import type { Column } from "./columns.ts";
import type { ChangeKind, ComparisonSummary, RowChange } from "./compare.ts";
import type { ExportFormat } from "./export.ts";
import type { DataFormat } from "./format.ts";
import type { RowKey } from "./history.ts";
import type { Cell } from "./tables.ts";

export interface TabInfo {
	name?: string;
	rowCount: number;
	columns: Array<Column>;
}

/** One place a file can be downloaded from. */
export interface FileRequest {
	url: string;
	headers?: Record<string, string>;
}

export interface Arrangement {
	tab: number;
	sort?: Sort;
	filters: Record<string, string>;
	search?: string;
	/** Whether to show the comparison made last, rather than the file on its own. */
	isCompared: boolean;
	/** Shows only rows that changed in this way. */
	only?: ChangeKind;
}

export type Request =
	| { type: "load"; files: Array<FileRequest>; format?: DataFormat }
	/** The files are an earlier version of the one that is loaded. */
	| { type: "compare"; files: Array<FileRequest>; tab: number; matchBy?: string }
	| { type: "arrange"; version: number; arrangement: Arrangement }
	| { type: "rows"; version: number; block: number; start: number; end: number }
	| { type: "row"; version: number; index: number }
	/** Finds the next changed row after this one, or before it when step is -1. */
	| { type: "step"; version: number; from: number; step: 1 | -1 }
	| { type: "chart"; version: number; column: number }
	| { type: "summary"; version: number; column: number }
	| { type: "export"; version: number; format: ExportFormat };

export type LoadErrorCode =
	| "not_found"
	| "blocked"
	| "refused"
	| "bad_token"
	| "too_large"
	| "unreadable"
	| "web_page"
	| "stored_elsewhere";

export type Reply =
	/** The total is absent until it is known, and is reached when only opening the file is left. */
	| { type: "progress"; bytes: number; total?: number }
	| { type: "loaded"; bytes: number; tabs: Array<TabInfo> }
	| { type: "failed"; code: LoadErrorCode; detail?: string }
	| { type: "compared"; tab: number; info: TabInfo; comparison: ComparisonSummary }
	| { type: "compare_failed"; tab: number; code: LoadErrorCode | "no_such_list" }
	| { type: "arranged"; version: number; count: number }
	| {
			type: "rows";
			version: number;
			block: number;
			rows: Array<Array<Cell>>;
			changes?: Array<RowChange | undefined>;
	  }
	/** The key is absent when nothing tells the rows apart. */
	| {
			type: "row";
			version: number;
			index: number;
			row: Array<Cell>;
			change?: RowChange;
			key?: RowKey;
	  }
	/** With the columns that changed, when only some did. */
	| { type: "step"; version: number; index?: number; columns: Array<number> }
	/** Columns with too many values to draw come with a full count of them. */
	| { type: "chart"; version: number; column: number; bars?: Array<Bar>; distinct?: number }
	| { type: "summary"; version: number; column: number; summary: Summary }
	| { type: "exported"; version: number; format: ExportFormat; blob: Blob };
