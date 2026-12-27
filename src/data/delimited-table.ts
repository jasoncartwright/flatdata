/**
 * Turns CSV and TSV text into a table. The first row is taken to be the headings, unless it is far emptier than the
 * rest. Then it is likely to be a title or notes, so this looks below it for the headings, as in a spreadsheet.
 */
import { DELIMITERS, parseDelimited, sniffDelimiter, SNIFF_LENGTH } from "./delimited.ts";
import {
	filledIn,
	findHeadings,
	isFilled,
	tidy,
	toTable,
	uniqueNames,
	wholeSheet,
} from "./headings.ts";
import type { Found } from "./headings.ts";
import type { Cell, Table } from "./tables.ts";

/** How many rows are looked at to see what shape the table is. */
const SAMPLE_ROWS = 500;
/** A first row with at least this much of what most rows have is the headings. */
const MIN_FILLED = 0.5;
/** Tables this narrow need more to go on, as a list with commas in it looks the same. */
const NARROW = 2;
/** A column is of numbers if this much of it is. */
const MOSTLY = 0.7;
/** With more than this much of a row coming up again below it, it is data. */
const MAX_REPEATED = 0.2;
/** The first line that Excel can be given to say what is between the values. */
const SEPARATOR_LINE = /^"?sep=(?<delimiter>.)"?\r?\n/iu;
/** Numbers and dates, with any signs and symbols around them. */
const NUMBER_OR_DATE =
	/^(?:[^\p{L}\d]*\d[^\p{L}]*|\d{1,2}[ /-]\p{L}{3,9}[ /-]\d{2,4}|\d{4}-\d\d-\d\d[T ][\d:.]+Z?)$/u;
/** Such as 2024, 2023/24 or 2023-2024. */
const YEARS = /^(?:1[89]|2[01])\d{2}(?:\s?[/–-]\s?(?:\d{2}|\d{4}))?$/u;
const COMMENT = /^#+\s*/u;
const HAS_WORDS = /[\p{L}\d]/u;

type TextRow = Array<string>;
type Row = Array<Cell>;

function toCells(row: TextRow): Array<Cell> {
	const cells = row.map((cell) => (cell.trim() === "" ? null : cell));
	return cells.some((cell) => cell !== null) ? cells : [];
}

function isComment([first = ""]: TextRow = []): boolean {
	return first.startsWith("#");
}

function isWord(cell: Cell): boolean {
	const text = String(cell).trim();
	return YEARS.test(text) || !NUMBER_OR_DATE.test(text);
}

/** Whether a column of numbers or dates has a word over it, which makes that row the headings. */
function hasNumbersBelow(names: Array<string>, columns: Array<TextRow>): boolean {
	return names.some((name, position) => {
		const values = columns[position] ?? [];
		const numbers = values.filter((value) => NUMBER_OR_DATE.test(value));
		return (
			name !== "" && isWord(name) && numbers.length > 0 && numbers.length >= values.length * MOSTLY
		);
	});
}

/** Names the columns that the row of headings leaves out, when a row above has a heading for them. */
function nameFromAbove(names: Array<string>, columns: Array<TextRow>, above: Array<Row>): TextRow {
	// A line with one thing on it is a title.
	const rows = above.filter((row) => filledIn(row).length > 1).toReversed();
	return names.map((name, position) => {
		if (name !== "" || columns[position]?.length === 0) {
			return name;
		}
		const cell = rows.map((row) => row[position]).find(isFilled);
		return tidy(cell);
	});
}

/** Looks for the headings from a row on, as nothing that comes before it can be them. */
function findFrom(rows: Array<TextRow>, start: number): (Found & { isSure: boolean }) | undefined {
	const sample = rows.slice(start, start + SAMPLE_ROWS).map(toCells);
	const found = findHeadings({ rows: sample, merges: [] }, isWord);
	if (!found) {
		return undefined;
	}
	const { top, bottom, names } = found;
	const body = sample.slice(bottom + 1);
	const columns = names.map((_, position) =>
		body.flatMap((row) => (isFilled(row[position]) ? [String(row[position]).trim()] : [])),
	);
	const isSure = hasNumbersBelow(names, columns);
	const width = names.filter((name) => name !== "").length;
	// Headings aren't repeated further down, as the values in a row of data often are.
	const repeated = names.filter((name, position) => columns[position]?.includes(name)).length;
	if (repeated > width * MAX_REPEATED || (width <= NARROW && !isSure)) {
		return undefined;
	}
	return {
		top: top + start,
		bottom: bottom + start,
		names: nameFromAbove(names, columns, sample.slice(0, top)),
		isSure,
	};
}

/** Whether the first row is so much emptier than the others that it can't be their headings. */
function startsAbove(rows: Array<TextRow>): boolean {
	const counts = rows
		.slice(0, SAMPLE_ROWS)
		.flatMap((row) => {
			const { length } = filledIn(toCells(row));
			return length > 1 ? [length] : [];
		})
		.toSorted((a, b) => a - b);
	const typical = counts[Math.floor(counts.length / 2)] ?? 0;
	const first = toCells(rows[0] ?? []);
	// Row names are often left without a heading.
	const isUnnamed = first.length > 1 && !isFilled(first[0]) && isFilled(first[1]);
	const filled = filledIn(first).length + (isUnnamed ? 1 : 0);
	return filled < Math.max(typical * MIN_FILLED, Math.min(typical, NARROW));
}

function findAfterComments(lines: Array<TextRow>): Found | undefined {
	const comments = lines.findIndex((row) => !isComment(row));
	const found = comments === -1 ? undefined : findFrom(lines, comments);
	const last = comments - 1;
	const [first = "", ...others] = lines[last] ?? [];
	// The headings can be on the last line of the comments.
	if (!found?.isSure && others.length > 0 && others.length + 1 === lines[comments]?.length) {
		const names = [first.replace(COMMENT, ""), ...others].map(tidy);
		return last === 0 ? undefined : { top: last, bottom: last, names };
	}
	return found;
}

/** Finds the headings if they aren't on the first row, and gives the rows back without any blank ones. */
function findBelow(rows: Array<TextRow>): (Found & { lines: Array<TextRow> }) | undefined {
	const isCommented = isComment(rows[0]);
	if (!isCommented && !startsAbove(rows)) {
		return undefined;
	}
	const lines = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
	const found = isCommented ? findAfterComments(lines) : findFrom(lines, 0);
	return found && { ...found, lines };
}

/** Tries each delimiter, for files that start with something other than their table. */
function sniffBelow(text: string): string {
	const sample = text.slice(0, SNIFF_LENGTH);
	const widths = DELIMITERS.map((delimiter) => ({
		delimiter,
		width: findBelow(parseDelimited(sample, delimiter))?.names.length ?? 0,
	}));
	const [best] = widths.toSorted((a, b) => b.width - a.width);
	return best && best.width > 0 ? best.delimiter : ",";
}

/** Writes a line from above the table as text, as the commas in it may only be punctuation. */
function joinLine(row: TextRow, delimiter: string): Array<Cell> {
	const parts = toCells(row).filter(isFilled).map(String);
	const [first = "", second = ""] = parts;
	// Such as "Source","World Bank", though not when they are halves of a sentence.
	const isPair = parts.length === 2 && !first.startsWith("#") && !second.startsWith(" ");
	const between = first.trimEnd().endsWith(":") ? " " : ": ";
	const text = tidy(parts.join(isPair ? between : delimiter).replace(COMMENT, ""));
	return HAS_WORDS.test(text) ? [text] : [];
}

export function readDelimited(text: string, known: string | undefined, isWhole: boolean): Table {
	const line = SEPARATOR_LINE.exec(text);
	const body = line ? text.slice(line[0].length) : text;
	const delimiter = known ?? line?.groups?.delimiter ?? sniffDelimiter(body) ?? sniffBelow(body);
	const rows = parseDelimited(body, delimiter);
	if (isWhole) {
		return wholeSheet({ rows }, "whole");
	}
	const found = findBelow(rows);
	if (found) {
		const cells = found.lines.map((row, position) =>
			position < found.top ? joinLine(row, delimiter) : toCells(row),
		);
		return toTable({ rows: cells, merges: [] }, found);
	}
	const [header = [], ...others] = rows;
	const width = others.reduce((most, row) => Math.max(most, row.length), header.length);
	return { columns: uniqueNames(header, width), rows: others };
}
