/** Works out what each column holds, and sorts and filters by it. */
import type { Sort } from "../view.ts";
import type { Cell, Table } from "./tables.ts";

export type ColumnType = "text" | "number" | "date";

export interface Column {
	name: string;
	type: ColumnType;
	/** Longest value in a sample of rows, in characters. */
	length: number;
	/** How many different values it holds. Counting stops just past MAX_DISTINCT. */
	distinct: number;
	/** Every value it holds, when there are few enough to choose from. */
	values?: Array<ValueCount>;
	/** The value that every row holds, when they all hold the same one. */
	constant?: string;
}

export interface ValueCount {
	/** Empty cells are counted under an empty value. */
	value: string;
	count: number;
}

/** Columns with this many different values or fewer offer them as a list to filter by. */
export const MAX_CHOICES = 12;
export const MAX_DISTINCT = 1000;
/** As far as a column with more than that is counted, once it comes into view. */
export const MAX_COUNTED = 100_000;
const MAX_CHOICE_LENGTH = 100;

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/u;
const NUMBER =
	/^[+-]?(?:(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const DATE =
	/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u;
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/u;
const BOUND = /^(?<year>\d{4})(?:-(?<month>\d{1,2})(?:-(?<day>\d{1,2}))?)?$/u;
const EPOCH_MS = /^-?\d{5,}$/u;
const WIDTH_SAMPLE = 200;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function isEmpty(cell: Cell | undefined): cell is null | undefined | "" {
	return cell === null || cell === undefined || cell === "";
}

export function textOf(cell: Cell | undefined): string {
	return isEmpty(cell) ? "" : String(cell);
}

function toNumber(cell: Cell): number {
	if (typeof cell === "number") {
		return cell;
	}
	if (typeof cell !== "string") {
		return Number.NaN;
	}
	// Most numbers are plain ones, which this finds sooner.
	if (PLAIN_NUMBER.test(cell)) {
		return Number(cell);
	}
	return NUMBER.test(cell.trim()) ? Number(cell.replaceAll(",", "")) : Number.NaN;
}

function toTime(cell: Cell): number {
	if (typeof cell !== "string" || !DATE.test(cell)) {
		return Number.NaN;
	}
	// Times with no zone are all read as UTC, so they compare the same for everyone.
	const iso = cell.replace(" ", "T");
	return Date.parse(iso.length === 10 || HAS_ZONE.test(iso.slice(10)) ? iso : `${iso}Z`);
}

export const CONVERT = { number: toNumber, date: toTime };

/** Puts values in the order people expect: 2 before 10, and empty last. */
export function compareValues(a: ValueCount, b: ValueCount): number {
	if (a.value === "" || b.value === "") {
		return a.value === "" ? 1 : -1;
	}
	return collator.compare(a.value, b.value);
}

/** Puts the most common values first. */
function compareCounts(a: ValueCount, b: ValueCount): number {
	return b.count - a.count || compareValues(a, b);
}

/** What has been learnt about a column so far, while going through the rows. */
interface Reading {
	/** The type every value has had, or nothing before the first one. */
	type?: ColumnType;
	counts: Map<string, number>;
	empty: number;
}

/** Works out the type from a column's first value. Nothing is both a number and a date. */
function firstType(cell: Cell): ColumnType {
	if (!Number.isNaN(toNumber(cell))) {
		return "number";
	}
	return Number.isNaN(toTime(cell)) ? "text" : "date";
}

function readCell(reading: Reading, cell: Cell | undefined): void {
	if (isEmpty(cell)) {
		reading.empty += 1;
		return;
	}
	const { type, counts } = reading;
	if (type === undefined) {
		reading.type = firstType(cell);
	} else if (type !== "text" && Number.isNaN(CONVERT[type](cell))) {
		reading.type = "text";
	}
	if (counts.size <= MAX_DISTINCT) {
		const value = String(cell);
		counts.set(value, (counts.get(value) ?? 0) + 1);
	}
}

function describeValues({
	counts,
	empty,
}: Reading): Pick<Column, "distinct" | "values" | "constant"> {
	const distinct = counts.size;
	const values = [...counts].map(([value, count]) => ({ value, count }));
	const isShort = values.every(
		({ value }) => value.length <= MAX_CHOICE_LENGTH && !value.includes("\n"),
	);
	const [only] = values;
	if (only && distinct === 1 && empty === 0 && isShort) {
		return { distinct, constant: only.value };
	}
	if (empty > 0) {
		values.push({ value: "", count: empty });
	}
	return distinct <= MAX_CHOICES && values.length > 1 && isShort
		? { distinct, values: values.toSorted(compareCounts) }
		: { distinct };
}

/** Counts the different values in a column, stopping just past MAX_COUNTED. */
export function countDistinct({ rows }: Table, index: number): number {
	const seen = new Set<string>();
	for (const row of rows) {
		const cell = row[index];
		if (!isEmpty(cell)) {
			seen.add(String(cell));
			if (seen.size > MAX_COUNTED) {
				break;
			}
		}
	}
	return seen.size;
}

export function describeColumns({ columns, rows }: Table): Array<Column> {
	const readings = columns.map((): Reading => ({ counts: new Map(), empty: 0 }));
	// Going along each row in turn is several times quicker than going down each column, as a
	// row's values are close together in memory.
	for (const row of rows) {
		for (let index = 0; index < readings.length; index += 1) {
			const reading = readings[index];
			if (reading) {
				readCell(reading, row[index]);
			}
		}
	}
	const step = Math.max(1, Math.floor(rows.length / WIDTH_SAMPLE));
	return columns.map((name, index) => {
		let length = 0;
		for (let at = 0; at < rows.length; at += step) {
			length = Math.max(length, textOf(rows[at]?.[index]).length);
		}
		const reading = readings[index] ?? { counts: new Map(), empty: 0 };
		return { name, type: reading.type ?? "text", length, ...describeValues(reading) };
	});
}

/** Reads one end of a date range. "2024" as an upper end means the last moment of 2024. */
function dateBound(text: string, isUpper: boolean): number {
	const parts = BOUND.exec(text)?.groups;
	if (parts?.year === undefined) {
		return EPOCH_MS.test(text) ? Number(text) : toTime(text);
	}
	const year = Number(parts.year);
	const month = parts.month === undefined ? undefined : Number(parts.month) - 1;
	const day = parts.day === undefined ? undefined : Number(parts.day);
	if (!isUpper) {
		return Date.UTC(year, month ?? 0, day ?? 1);
	}
	if (month === undefined) {
		return Date.UTC(year + 1, 0, 1) - 1;
	}
	return (day === undefined ? Date.UTC(year, month + 1, 1) : Date.UTC(year, month, day + 1)) - 1;
}

/** Splits "10,20", "10," or ",20" into its two ends. */
export function splitRange(filter: string): [string, string] {
	const at = filter.indexOf(",");
	return at === -1
		? [filter.trim(), ""]
		: [filter.slice(0, at).trim(), filter.slice(at + 1).trim()];
}

type Test = (cell: Cell | undefined) => boolean;

/** A filter that starts with = lists the exact values wanted, one to a line. */
export function exactValues(filter: string): Array<string> | undefined {
	return filter.startsWith("=") ? filter.slice(1).split("\n") : undefined;
}

export function exactFilter(values: Array<string>): string {
	return values.length === 0 ? "" : `=${values.join("\n")}`;
}

/** Any filter can start with ! to hide the rows it finds. This takes the ! off. */
export function splitHiding(filter: string): [isHiding: boolean, filter: string] {
	return filter.startsWith("!") ? [true, filter.slice(1).trimStart()] : [false, filter];
}

export function hidingFilter(filter: string): string {
	return filter === "" ? "" : `!${filter}`;
}

/** Gives nothing for a filter that is only half typed, as every row is shown until it makes sense. */
function testFor(type: ColumnType, whole: string): Test | undefined {
	const [isHiding, filter] = splitHiding(whole);
	const finds = filter === "" ? undefined : findingTest(type, filter);
	return finds && isHiding ? (cell) => !finds(cell) : finds;
}

function findingTest(type: ColumnType, filter: string): Test | undefined {
	const exact = exactValues(filter);
	if (exact) {
		const wanted = new Set(exact);
		return (cell) => wanted.has(isEmpty(cell) ? "" : String(cell));
	}
	if (type === "text") {
		const wanted = filter.toLowerCase();
		return (cell) => !isEmpty(cell) && String(cell).toLowerCase().includes(wanted);
	}
	const [low, high] = splitRange(filter);
	const toBound = (text: string, isUpper: boolean): number =>
		type === "date" ? dateBound(text, isUpper) : toNumber(text);
	// A half-typed bound such as "-" is ignored.
	const from = toBound(low, false);
	const to = toBound(high, true);
	const min = Number.isNaN(from) ? -Infinity : from;
	const max = Number.isNaN(to) ? Infinity : to;
	if (min === -Infinity && max === Infinity) {
		return undefined;
	}
	return (cell) => {
		if (isEmpty(cell)) {
			return false;
		}
		const value = CONVERT[type](cell);
		return value >= min && value <= max;
	};
}

/** Gives each different value its place in order. Those that sort the same share one. */
function rankText(values: Iterable<string>): Map<string, number> {
	const ranks = new Map<string, number>();
	let previous: string | undefined;
	let rank = 0;
	for (const value of [...new Set(values)].toSorted(collator.compare)) {
		if (previous !== undefined && collator.compare(previous, value) !== 0) {
			rank += 1;
		}
		ranks.set(value, rank);
		previous = value;
	}
	return ranks;
}

/** A number for each of these rows that sorts the way its value does, by the row's position. */
function sortKeys(
	rows: Table["rows"],
	positions: Array<number>,
	index: number,
	type: ColumnType,
): Float64Array {
	const keys = new Float64Array(rows.length);
	if (type === "text") {
		// Comparing text is slow, so each different value is only sorted once.
		const texts = positions.map((position) => textOf(rows[position]?.[index]));
		const ranks = rankText(texts);
		for (const [at, position] of positions.entries()) {
			keys[position] = ranks.get(texts[at] ?? "") ?? 0;
		}
	} else {
		const convert = CONVERT[type];
		for (const position of positions) {
			keys[position] = convert(rows[position]?.[index] ?? null);
		}
	}
	return keys;
}

/** Returns the positions of the rows to show, in the order to show them. */
export function arrange(
	{ rows }: Table,
	columns: Array<Column>,
	{ sort, filters }: { sort?: Sort; filters: Record<string, string> },
	isWanted: (position: number) => boolean = () => true,
): Array<number> {
	const tests = columns.flatMap(({ name, type }, index) => {
		const filter = Object.hasOwn(filters, name) ? filters[name] : undefined;
		const test = filter ? testFor(type, filter) : undefined;
		return test ? [{ index, test }] : [];
	});
	const order: Array<number> = [];
	for (const [position, row] of rows.entries()) {
		if (isWanted(position) && tests.every(({ index, test }) => test(row[index]))) {
			order.push(position);
		}
	}

	const sorted = columns.findIndex(({ name }) => name === sort?.column);
	const type = columns[sorted]?.type;
	if (!sort || type === undefined) {
		return order;
	}
	const direction = sort.descending ? -1 : 1;
	const filled = order.filter((position) => !isEmpty(rows[position]?.[sorted]));
	const empty = order.filter((position) => isEmpty(rows[position]?.[sorted]));
	const keys = sortKeys(rows, filled, sorted, type);
	filled.sort((a, b) => direction * ((keys[a] ?? 0) - (keys[b] ?? 0)));
	// Rows with nothing to sort by go last, whichever way the column is sorted.
	return [...filled, ...empty];
}
