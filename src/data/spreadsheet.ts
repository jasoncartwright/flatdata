/**
 * Turns the sheets of an Excel or OpenDocument file into tables. Many have a title and notes above the table, so this
 * looks for the row that holds the headings. When there isn't one, the sheet is shown as it is.
 */
import { readExcel } from "./excel.ts";
import { findHeadings, toTable, wholeSheet } from "./headings.ts";
import { readOpenDocument } from "./open-document.ts";
import type { Table } from "./tables.ts";
import type { Zip } from "./zip.ts";

const ASIDE =
	/\b(?:cover|contents|notes?|read ?me|metadata|guide|guidance|introduction|information|about|definitions?|glossary)\b/iu;
/** Longer sheets than this are data, whatever they are called. */
const MAX_ASIDE_ROWS = 200;
/** Sheets with no table and fewer columns than this are only writing. */
const MIN_COLUMNS = 3;
/** Files that say what kind of thing a zip file is, if it isn't only a way to pack others. */
const OPEN_DOCUMENT_MARK = "META-INF/manifest.xml";

function isAside({ name = "", columns, rows, sheet }: Table): boolean {
	const isNamed = rows.length < MAX_ASIDE_ROWS && ASIDE.test(name.replaceAll("_", " "));
	return isNamed || (sheet?.shows === "no_table" && columns.length < MIN_COLUMNS);
}

/** Goes by what is in it, as either kind can have the other's name. */
export async function readSpreadsheet(zip: Zip, isWhole: boolean): Promise<Array<Table>> {
	const sheets = await (zip.has(OPEN_DOCUMENT_MARK) ? readOpenDocument(zip) : readExcel(zip));
	const tables = sheets.map((sheet) => {
		const found = findHeadings(sheet);
		const table = found ? toTable(sheet, found) : wholeSheet(sheet, "no_table");
		const shown = isWhole ? wholeSheet(sheet, "whole") : table;
		return { ...shown, isAside: isAside(table) };
	});
	// The first real table is the one to open on, unless there are none.
	const hasMain = tables.some((table) => !table.isAside);
	const sorted = tables
		.map(({ isAside: isLast, ...table }): Table => {
			const { shows = "whole", notes = [] } = table.sheet ?? {};
			return { ...table, sheet: { shows, notes, isAside: isLast && hasMain } };
		})
		.toSorted((a, b) => Number(a.sheet?.isAside) - Number(b.sheet?.isAside));
	return sorted.length > 0 ? sorted : [{ columns: [], rows: [] }];
}
