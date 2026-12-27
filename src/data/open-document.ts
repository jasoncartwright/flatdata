/** Reads the sheets of an OpenDocument spreadsheet, which LibreOffice and others save as .ods. */
import { LoadError } from "./load-error.ts";
import { MAX_COLUMNS, MAX_ROWS, NOT_A_SPREADSHEET, roundOff, writeDuration } from "./sheet.ts";
import type { Merge, Sheet } from "./sheet.ts";
import type { Cell } from "./tables.ts";
import { attributesOf, decode } from "./xml.ts";
import type { Zip } from "./zip.ts";

/** One row or cell can stand for a great many that are the same, so a small file could fill the memory. */
const MAX_CELLS = 20_000_000;

/** What can be in a tag, which ends at the first > that isn't in quotes. */
const INSIDE = String.raw`(?:[^>"'/]|"[^"]*"|'[^']*'|/(?!>))*`;
const TABLE = new RegExp(`<table:table(?<tag>\\s${INSIDE})>`, "gu");
const TABLE_END = "</table:table>";
const ROW = new RegExp(
	`<table:table-row(?<tag>\\s${INSIDE})?(?:/>|>(?<inner>[\\s\\S]*?)</table:table-row>)`,
	"gu",
);
const CELL = new RegExp(
	`<table:(?<kind>covered-)?table-cell(?<tag>\\s${INSIDE})?(?:/>|>(?<inner>[\\s\\S]*?)</table:(?:covered-)?table-cell>)`,
	"gu",
);
const STYLE = /<style:style(?<tag>\s[^>]*)>(?<inner>[\s\S]*?)<\/style:style>/gu;
/** Comments and drawings, and how to pronounce Japanese text. None are part of a cell's value. */
const ASIDES = new RegExp(
	`<(?<name>office:annotation|draw:[\\w-]+|text:ruby-text)(?:\\s${INSIDE})?(?:/>|>[\\s\\S]*?</\\k<name>>)`,
	"gu",
);
const PARAGRAPH = new RegExp(
	`<text:(?<name>p|h)(?:\\s${INSIDE})?(?:/>|>(?<inner>[\\s\\S]*?)</text:\\k<name>>)`,
	"gu",
);
const SPACES = /<text:s(?:\s[^>]*?text:c="(?<count>\d+)"[^>]*|\s*\/)?>/gu;
const TIME =
	/^(?<sign>-)?P(?:(?<days>\d+)D)?T(?:(?<hours>\d+)H)?(?:(?<minutes>\d+)M)?(?:(?<seconds>[\d.]+)S)?$/u;

/** Any run of spaces and new lines in the XML counts as one space, and others are written as tags. */
function textIn(xml: string): string {
	return [...xml.replaceAll(ASIDES, "").matchAll(PARAGRAPH)]
		.map(({ groups }) =>
			decode(
				(groups?.inner ?? "")
					.replaceAll(/[ \t\r\n]+/gu, " ")
					.replaceAll(SPACES, (_, count = "1") => " ".repeat(Math.min(Number(count), 1000)))
					.replaceAll(/<text:tab\b[^>]*>/gu, "\t")
					.replaceAll(/<text:line-break\b[^>]*>/gu, "\n")
					.replaceAll(/<[^>]*>/gu, ""),
			),
		)
		.join("\n");
}

/** Shows dates in the same way as those from Excel. */
function toDate(value: string): string {
	return value.slice(0, 19).replace("T00:00:00", "").replace("T", " ");
}

function toTime(value: string): string {
	const { groups } = TIME.exec(value) ?? {};
	if (!groups) {
		return value;
	}
	const { sign = "", days = 0, hours = 0, minutes = 0, seconds = 0 } = groups;
	const total = (Number(days) * 24 + Number(hours)) * 3600 + Number(minutes) * 60 + Number(seconds);
	return sign + writeDuration(Math.round(total));
}

function readCell(tag: Map<string, string>, inner: string): Cell {
	const type = tag.get("office:value-type");
	const value = tag.get("office:value");
	const date = tag.get("office:date-value");
	const time = tag.get("office:time-value");
	if (type === "date" && date !== undefined) {
		return toDate(date);
	}
	if (type === "time" && time !== undefined) {
		return toTime(time);
	}
	if (type === "boolean") {
		return tag.get("office:boolean-value") === "true";
	}
	if (type !== "string" && value !== undefined && value !== "" && !Number.isNaN(Number(value))) {
		return roundOff(Number(value));
	}
	// Errors, such as #N/A, are only in what the cell shows.
	const text = tag.get("office:string-value") || textIn(inner);
	return text.trim() === "" ? null : text;
}

function countIn(tag: Map<string, string>, name: string): number {
	return Math.max(1, Number(tag.get(`table:number-${name}`) ?? 1) || 1);
}

interface RowOfCells {
	cells: Array<Cell>;
	/** Cells that are joined to others, as how many rows and columns they take up. */
	merged: Array<{ column: number; height: number; width: number }>;
}

function readRow(xml: string): RowOfCells {
	const cells: Array<Cell> = [];
	const merged: RowOfCells["merged"] = [];
	let column = 0;
	for (const { groups = {} } of xml.matchAll(CELL)) {
		const tag = attributesOf(groups.tag ?? "");
		// A covered cell is hidden under the one it is joined to, but can still hold something.
		const cell = groups.kind === undefined ? readCell(tag, groups.inner ?? "") : null;
		const end = Math.min(MAX_COLUMNS, column + countIn(tag, "columns-repeated"));
		if (cell !== null) {
			while (cells.length < column) {
				cells.push(null);
			}
			while (cells.length < end) {
				cells.push(cell);
			}
		}
		const height = countIn(tag, "rows-spanned");
		const width = countIn(tag, "columns-spanned");
		if (height > 1 || width > 1) {
			merged.push({ column, height, width });
		}
		column = end;
	}
	return { cells, merged };
}

/** Adds up the cells in every sheet, and stops when there are too many. */
type Count = (cells: number) => void;

function readSheet(name: string, xml: string, count: Count): Sheet {
	const rows: Sheet["rows"] = [];
	const merges: Array<Merge> = [];
	let top = 0;
	for (const { groups = {} } of xml.matchAll(ROW)) {
		const end = Math.min(MAX_ROWS, top + countIn(attributesOf(groups.tag ?? ""), "rows-repeated"));
		const { cells, merged } = readRow(groups.inner ?? "");
		if (cells.length > 0) {
			count(cells.length * (end - top));
			while (rows.length < top) {
				rows.push([]);
			}
			while (rows.length < end) {
				rows.push([...cells]);
			}
		}
		for (const { column, height, width } of merged) {
			merges.push({ top, left: column, bottom: top + height - 1, right: column + width - 1 });
		}
		top = end;
	}
	return { name, rows, merges };
}

/** The styles that hide a whole sheet. */
function hiddenStyles(xml: string): Set<string | undefined> {
	return new Set(
		[...xml.matchAll(STYLE)].flatMap(({ groups: { tag = "", inner = "" } = {} }) =>
			inner.includes('table:display="false"') ? [attributesOf(tag).get("style:name")] : [],
		),
	);
}

export async function readOpenDocument({ read }: Zip): Promise<Array<Sheet>> {
	const manifest = (await read("META-INF/manifest.xml")) ?? "";
	if (manifest.includes("encryption-data")) {
		throw new LoadError("locked");
	}
	const xml = (await read("content.xml")) ?? "";
	const start = xml.indexOf("<office:spreadsheet");
	if (start === -1) {
		throw new Error(NOT_A_SPREADSHEET);
	}
	const hidden = hiddenStyles(xml.slice(0, start));
	let total = 0;
	const count = (cells: number): void => {
		total += cells;
		if (total > MAX_CELLS) {
			throw new LoadError("too_large");
		}
	};
	return Array.from(xml.slice(start).matchAll(TABLE), ({ 0: found, index, groups = {} }): Sheet => {
		const tag = attributesOf(groups.tag ?? "");
		const from = start + index + found.length;
		// Browsers can run out of memory if a pattern has to match a whole sheet.
		const end = xml.indexOf(TABLE_END, from);
		const inner = xml.slice(from, end === -1 ? undefined : end);
		// Copies of other files that this one refers to are kept as sheets as well.
		const isShown =
			!hidden.has(tag.get("table:style-name")) && !inner.includes("<table:table-source");
		return isShown
			? readSheet(tag.get("table:name") ?? "", inner, count)
			: { name: "", rows: [], merges: [] };
	}).filter(({ rows }) => rows.length > 0);
}
