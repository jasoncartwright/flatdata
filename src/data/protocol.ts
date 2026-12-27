/** Messages between the page and the background thread that holds the data. */
import type { Sort } from "../view.ts";
import type { Bar, Summary } from "./charts.ts";
import type { Column, Suggestions } from "./columns.ts";
import type { ChangeKind, ComparisonSummary, RowChange } from "./compare.ts";
import type { ExportFormat } from "./export.ts";
import type { DataFormat } from "./format.ts";
import type { RowKey } from "./history.ts";
import type { Geometry, PlaceColumns } from "./places.ts";
import type { Cell, SheetInfo } from "./tables.ts";
import type { ZippedFile } from "./zip.ts";

export interface TabInfo {
	name?: string;
	rowCount: number;
	columns: Array<Column>;
	/** Whether some columns seem to say where each row is. */
	hasPlaces: boolean;
	/** How many rows the file has, when it was too big to read them all. */
	totalRows?: number;
	/** Columns that were left out, as they hold pictures or the like. */
	leftOut?: Array<string>;
	/** Set for a sheet of a spreadsheet. */
	sheet?: SheetInfo;
}

/** Where one of the rows being shown is. */
export interface RowPlace {
	index: number;
	geometry: Geometry;
	change?: ChangeKind;
}

/** One place a file can be downloaded from. */
export interface FileRequest {
	url: string;
	headers?: Record<string, string>;
}

/** Where to read a file from: places to download it, or a file on the visitor's own computer. */
export type FileSource = Array<FileRequest> | File;

/** How to read a file. */
export interface Reading {
	/** Absent when nothing but the file itself says what it is. */
	format?: DataFormat;
	/** Shows every row of a spreadsheet as it is, without looking for the tables in it. */
	isWholeSheet?: boolean;
	/** Which file to open, for a zip file. Absent means the only one. */
	zipFile?: string;
}

export interface ZipContents {
	/** The files in it that can be opened. */
	files: Array<ZippedFile>;
	/** Which one is open. */
	name?: string;
	/** All of the zip file, so that it needn't be downloaded again to open another. */
	buffer: ArrayBuffer;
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
	| { type: "load"; files: FileSource; reading: Reading }
	/** The files are an earlier version of the one that is loaded. */
	| { type: "compare"; files: Array<FileRequest>; tab: number; matchBy?: string }
	| { type: "arrange"; version: number; arrangement: Arrangement }
	| { type: "rows"; version: number; block: number; start: number; end: number }
	/** The answer says whether it was asked for by the map, which only shows some of it. */
	| { type: "row"; version: number; index: number; isForMap?: boolean }
	/** An empty setting works out which columns to use. */
	| { type: "places"; version: number; setting: string }
	/** Finds the next changed row after this one, or before it when step is -1. */
	| { type: "step"; version: number; from: number; step: 1 | -1 }
	| { type: "chart"; version: number; column: number }
	| { type: "summary"; version: number; column: number }
	/** Finds values that contain what is being typed in a filter, other than those hidden already. */
	| { type: "suggest"; version: number; column: number; words: string; without: Array<string> }
	/** Finds the columns that hold what was searched for. */
	| { type: "found"; version: number; search: string }
	/** With the only columns to write, by their place in the file, if not all of them. */
	| { type: "export"; version: number; format: ExportFormat; only?: Array<number> };

export interface OpenedZip extends Omit<ZipContents, "buffer"> {
	/** Set when it was downloaded, and has other files to open. */
	file?: File;
}

export type LoadErrorCode =
	| "not_found"
	| "blocked"
	| "refused"
	| "bad_token"
	| "too_large"
	| "too_large_to_compare"
	| "unreadable"
	| "web_page"
	| "stored_elsewhere"
	| "old_excel"
	| "locked"
	| "nothing_in_zip"
	| "no_places"
	| "several_files"
	| "gone";

export type Reply =
	/** The total is absent until it is known, and is reached when only opening the file is left. */
	| { type: "progress"; bytes: number; total?: number }
	| { type: "loaded"; bytes: number; tabs: Array<TabInfo>; zip?: OpenedZip }
	/** For a zip file that holds several files, or not the one that was asked for. */
	| { type: "choose"; zip: OpenedZip }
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
			isForMap?: boolean;
	  }
	/** The columns are absent when none say where the rows are. */
	| {
			type: "places";
			version: number;
			columns?: PlaceColumns;
			places: Array<RowPlace>;
			/** How many rows have no location that can be read. */
			missing: number;
			/** Whether there were too many to send them all. */
			isCut: boolean;
	  }
	/** With the columns that changed, when only some did. */
	| { type: "step"; version: number; index?: number; columns: Array<number> }
	/** Columns with too many values to draw come with a full count of them. */
	| { type: "chart"; version: number; column: number; bars?: Array<Bar>; distinct?: number }
	| { type: "summary"; version: number; column: number; summary: Summary }
	| {
			type: "suggested";
			version: number;
			column: number;
			words: string;
			suggestions: Suggestions;
	  }
	/** Those that hold it most often come first. */
	| { type: "found"; version: number; columns: Array<number> }
	| { type: "exported"; version: number; format: ExportFormat; blob: Blob };
