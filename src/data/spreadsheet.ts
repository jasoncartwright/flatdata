/**
 * Turns the sheets of an Excel or OpenDocument file into tables. Many have a title and notes above the table, so this
 * looks for the row that holds the headings. When there isn't one, the sheet is shown as it is.
 */
import type { Cell, Table } from "./tables.ts";
import { uniqueNames } from "./tables.ts";
import { readExcel } from "./excel.ts";
import { readOpenDocument } from "./open-document.ts";
import type { Merge, Sheet } from "./sheet.ts";
import type { Zip } from "./zip.ts";

/** Headings are only looked for this far down. */
const MAX_ABOVE = 40;
const MIN_ROWS = 3;
/** Headings fill at least this much of the columns that most rows do. */
const MIN_FILLED = 0.7;
/** How many of the headings have to be words, years or counting up. */
const MIN_LABELS = 0.7;
/** More than this many of them have to be different. */
const MIN_DIFFERENT = 0.5;
/** Fewer numbers than this that count up could be data. */
const MIN_COUNTING = 8;
/** With more rows of several cells than this above them, they aren't the headings. */
const MAX_WIDE_ABOVE = 5;
const ASIDE =
	/\b(?:cover|contents|notes?|read ?me|metadata|guide|guidance|introduction|information|about|definitions?|glossary)\b/iu;
/** Longer sheets than this are data, whatever they are called. */
const MAX_ASIDE_ROWS = 200;
/** Files that say what kind of thing a zip file is, if it isn't only a way to pack others. */
const OPEN_DOCUMENT_MARK = "META-INF/manifest.xml";
const FIRST_LETTER = 65;
const LETTERS = 26;

type Row = Array<Cell>;

interface Found {
	/** The first and last rows that the headings are on. */
	top: number;
	bottom: number;
	names: Array<string>;
}

function isFilled(cell: Cell | undefined): cell is string | number | boolean {
	return cell !== null && cell !== undefined;
}

function filledIn(row: Row | undefined): Array<string | number | boolean> {
	return (row ?? []).filter(isFilled);
}

function widthOf(rows: Array<Row>): number {
	return rows.reduce((width, row) => Math.max(width, row.length), 0);
}

function letterFor(index: number): string {
	const rest = Math.floor(index / LETTERS);
	const last = String.fromCodePoint(FIRST_LETTER + (index % LETTERS));
	return rest === 0 ? last : letterFor(rest - 1) + last;
}

function isLabel(cell: Cell): boolean {
	const isYear = typeof cell === "number" && Number.isInteger(cell) && cell >= 1800 && cell <= 2200;
	return isYear || (typeof cell === "string" && Number.isNaN(Number(cell)));
}

/** How many cells could be headings. Numbers can be if they count up, as ages do. */
function countLabels(cells: Array<string | number | boolean>): number {
	const numbers = cells.map((cell) => (cell === "" ? Number.NaN : Number(cell)));
	const counting = numbers.filter(
		(value, index) => numbers[index - 1] === value - 1 || numbers[index + 1] === value + 1,
	).length;
	return cells.filter(isLabel).length + (counting >= MIN_COUNTING ? counting : 0);
}

/** Copies the value of each merged cell into every heading it covers. */
function spread(rows: Array<Row>, merges: Array<Merge>): Array<Row> {
	const copy = rows.map((row) => [...row]);
	for (const { top, left, bottom, right } of merges) {
		const value = rows[top]?.[left] ?? null;
		for (const row of copy.slice(top, bottom + 1)) {
			for (let column = left; value !== null && column <= right; column += 1) {
				while (row.length < column) {
					row.push(null);
				}
				row[column] = value;
			}
		}
	}
	return copy;
}

/** Includes the row above, if it groups some of the headings under others merged across them. */
function firstHeadingRow(rows: Array<Row>, merges: Array<Merge>, top: number): number {
	const left = rows[top]?.findIndex(isFilled) ?? 0;
	const isGrouped = merges.some(
		(merge) =>
			merge.top === top - 1 &&
			(merge.bottom >= top || (merge.right > merge.left && merge.left > left)) &&
			isFilled(rows[merge.top]?.[merge.left]),
	);
	return isGrouped ? top - 1 : top;
}

/** Headings can take several rows, when some are grouped under another that is merged across them. */
function lastHeadingRow(rows: Array<Row>, merges: Array<Merge>, top: number): number {
	const starting = merges.filter((merge) => merge.top === top);
	let bottom = Math.max(top, ...starting.map((merge) => merge.bottom));
	const isGrouped = starting.some((merge) => merge.right > merge.left && merge.bottom === bottom);
	const next = filledIn(rows[bottom + 1]);
	if (isGrouped && next.length > 0 && next.every(isLabel)) {
		bottom += 1;
	}
	return bottom;
}

function namesFrom(rows: Array<Row>, width: number): Array<string> {
	return Array.from({ length: width }, (_, column) => {
		const parts = rows.flatMap((row) => {
			const cell = row[column];
			return isFilled(cell) ? [String(cell).replaceAll(/\s+/gu, " ").trim()] : [];
		});
		return [...new Set(parts)].join(": ");
	});
}

function isRepetitive(names: Array<string>): boolean {
	const filled = names.filter((name) => name !== "");
	return new Set(filled).size <= filled.length * MIN_DIFFERENT;
}

function carryAcross(row: Row, width: number): Row {
	let last: Cell = null;
	return Array.from({ length: width }, (_, index) => {
		last = row[index] ?? last;
		return last;
	});
}

/** The headings are the first row about as full as most of the rows, and nearly all words. */
function findHeadings({ rows, merges }: Sheet): Found | undefined {
	const counts = rows.map((row) => filledIn(row).length).filter((count) => count > 0);
	const wide = counts.filter((count) => count > 1).toSorted((a, b) => a - b);
	const typical = wide[Math.floor(wide.length / 2)];
	if (typical === undefined || wide.length < MIN_ROWS || wide.length <= counts.length / 2) {
		return undefined;
	}
	const start = rows.slice(0, MAX_ABOVE);
	const near = merges.filter(({ top, bottom }) => bottom < MAX_ABOVE && top < rows.length);
	const full = spread(start, near);
	let top = full.findIndex((row, index) => {
		const cells = filledIn(row);
		return (
			cells.length >= Math.max(2, typical * MIN_FILLED) &&
			// A title can be merged across the whole table.
			new Set(cells).size >= Math.min(MIN_ROWS, typical) &&
			countLabels(cells) >= cells.length * MIN_LABELS &&
			filledIn(rows[index + 1]).length > 0
		);
	});
	if (top === -1) {
		return undefined;
	}
	const above = start.slice(0, top);
	if (above.filter((row) => filledIn(row).length > 1).length > MAX_WIDE_ABOVE) {
		return undefined;
	}
	const bottom = lastHeadingRow(start, near, top);
	top = firstHeadingRow(full, near, top);
	const lines = full.slice(top, bottom + 1);
	const names = namesFrom(lines, widthOf(rows));
	if (!isRepetitive(names)) {
		return { top, bottom, names };
	}
	// Such as Q1 to Q4 under each year, where the year is only over the first of them.
	const group = above.at(-1) ?? [];
	const grouped = namesFrom([carryAcross(group, names.length), ...lines], names.length);
	return filledIn(group).length > 1 && !isRepetitive(grouped)
		? { top: top - 1, bottom, names: grouped }
		: undefined;
}

/** Gives every row the value of a cell that is merged down over it, so that it can be sorted. */
function fillDown(rows: Array<Row>, merges: Array<Merge>, from: number): void {
	for (const { top, left, bottom } of merges) {
		const value = rows[top]?.[left] ?? null;
		if (top >= from && value !== null) {
			for (const row of rows.slice(top + 1, bottom + 1)) {
				while (row.length < left) {
					row.push(null);
				}
				row[left] = value;
			}
		}
	}
}

/** Takes the notes off the end of a table: the last rows, if they only hold one thing. */
function takeNotes(rows: Array<Row>, width: number): Array<Row> {
	let end = rows.length;
	while (width >= MIN_ROWS && end > 1 && filledIn(rows[end - 1]).length === 1) {
		end -= 1;
	}
	return rows.splice(end);
}

function wholeSheet({ name, rows }: Sheet, shows: "no_table" | "whole"): Table {
	const columns = Array.from({ length: widthOf(rows) }, (_, index) => letterFor(index));
	return { name, columns, rows, sheet: { shows, notes: [], isAside: false } };
}

function toTable(sheet: Sheet, { top, bottom, names }: Found): Table {
	const { name, rows, merges } = sheet;
	fillDown(rows, merges, bottom + 1);
	const body = rows.slice(bottom + 1).filter((row) => row.length > 0);
	const used = new Set<number>();
	for (const row of body) {
		for (const [column, cell] of row.entries()) {
			if (cell !== null) {
				used.add(column);
			}
		}
	}
	const kept = names.flatMap((text, column) => (text !== "" || used.has(column) ? [column] : []));
	const below = takeNotes(body, kept.length);
	const notes = [...rows.slice(0, top), ...below].flatMap(filledIn).map(String);
	return {
		name,
		columns: uniqueNames(
			kept.map((column) => names[column] ?? ""),
			kept.length,
		),
		rows: body.map((row) => kept.map((column) => row[column] ?? null)),
		sheet: { shows: "table", notes, isAside: false },
	};
}

function isAside({ name = "", columns, rows, sheet }: Table): boolean {
	const isNamed = rows.length < MAX_ASIDE_ROWS && ASIDE.test(name.replaceAll("_", " "));
	return isNamed || (sheet?.shows === "no_table" && columns.length < MIN_ROWS);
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
