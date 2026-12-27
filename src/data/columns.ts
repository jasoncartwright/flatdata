/** Works out what each column holds, and sorts and filters by it. */
import type { Sort } from "../view.ts";
import { isLink } from "./links.ts";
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
	/** Set when most of its values are web addresses, which may lead to pictures. */
	hasLinks?: true;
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
/** Values are worth suggesting in columns where each comes up this often, on average. */
const MIN_REPEATS = 2;
const MAX_SUGGESTIONS = 3;

const PLAIN_NUMBER = /^-?(?:0|[1-9]\d{0,14})(?:\.\d+)?$/u;
const NUMBER =
	/^[+-]?(?:(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const DATE =
	/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u;
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/u;
const BOUND = /^(?<year>\d{4})(?:-(?<month>\d{1,2})(?:-(?<day>\d{1,2}))?)?$/u;
const EPOCH_MS = /^-?\d{5,}$/u;
const WIDTH_SAMPLE = 200;
const LINK_SAMPLE = 200;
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
	const isShort = values.every(({ value }) => isNameable(value));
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

function hasLinks({ type, counts }: Reading): boolean {
	const values = type === "text" ? [...counts.keys()].slice(0, LINK_SAMPLE) : [];
	return values.length > 0 && values.filter(isLink).length * 2 >= values.length;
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

/**
 * Counts each different value, to suggest while someone types. Gives nothing for columns such as
 * names and addresses, where few values come up twice.
 */
export function countValues({ rows }: Table, index: number): Array<ValueCount> | undefined {
	const counts = new Map<string, number>();
	let filled = 0;
	for (const row of rows) {
		const cell = row[index];
		if (!isEmpty(cell)) {
			const value = String(cell);
			filled += 1;
			counts.set(value, (counts.get(value) ?? 0) + 1);
			if (counts.size > MAX_COUNTED) {
				return undefined;
			}
		}
	}
	return filled < counts.size * MIN_REPEATS
		? undefined
		: [...counts].map(([value, count]) => ({ value, count })).toSorted(compareCounts);
}

export interface Suggestions {
	values: Array<ValueCount>;
	/** How many more there are. */
	more: number;
}

/** Finds values that contain some text. Those that start with it go first, then the most common. */
export function suggestValues(
	all: Array<ValueCount>,
	words: string,
	without: Array<string>,
): Suggestions {
	const wanted = words.toLowerCase();
	const unwanted = new Set(without);
	const starting: Array<ValueCount> = [];
	const others: Array<ValueCount> = [];
	for (const item of all) {
		const value = item.value.toLowerCase();
		if (value.includes(wanted) && !unwanted.has(item.value) && isNameable(item.value)) {
			if (value === wanted) {
				starting.unshift(item);
			} else {
				(value.startsWith(wanted) ? starting : others).push(item);
			}
		}
	}
	const found = [...starting, ...others];
	return {
		values: found.slice(0, MAX_SUGGESTIONS),
		more: Math.max(0, found.length - MAX_SUGGESTIONS),
	};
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
		return {
			name,
			type: reading.type ?? "text",
			length,
			...describeValues(reading),
			...(hasLinks(reading) ? { hasLinks: true } : null),
		};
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

/** A filter can start with ! to hide the rows it finds. This takes the ! off. */
export function splitHiding(filter: string): [isHiding: boolean, filter: string] {
	return filter.startsWith("!") ? [true, filter.slice(1).trimStart()] : [false, filter];
}

const HIDDEN = "!=";

/**
 * Takes the exact values to hide out of a filter. They go last, after != on a line of its own, so
 * "10,20", a line break and "!=15" is from 10 to 20 but not 15.
 */
export function splitHidden(filter: string): { main: string; hidden: Array<string> } {
	if (filter.startsWith(HIDDEN)) {
		return { main: "", hidden: filter.slice(HIDDEN.length).split("\n") };
	}
	const at = filter.startsWith("=") ? -1 : filter.indexOf(`\n${HIDDEN}`);
	return at === -1
		? { main: filter, hidden: [] }
		: { main: filter.slice(0, at), hidden: filter.slice(at + 1 + HIDDEN.length).split("\n") };
}

export function joinHidden(filter: string, values: Array<string>): string {
	const { main, hidden } = splitHidden(filter);
	const all = [...new Set([...hidden, ...values])];
	// A list of the only values to show already leaves out the rest.
	if (all.length === 0 || main.startsWith("=")) {
		return main;
	}
	return `${main === "" ? "" : `${main}\n`}${HIDDEN}${all.join("\n")}`;
}

/** Hides one more value, whatever the filter does already. */
export function hideValue(filter: string, value: string): string {
	const wanted = exactValues(filter);
	if (!wanted) {
		return joinHidden(filter, [value]);
	}
	const others = wanted.filter((other) => other !== value);
	return others.length === 0 || others.length === wanted.length
		? joinHidden("", [value])
		: exactFilter(others);
}

/** Takes one value out of those a filter names, whether it shows or hides them. */
export function dropValue(filter: string, value: string): string {
	const { main, hidden } = splitHidden(filter);
	const isOther = (other: string): boolean => other !== value;
	const wanted = exactValues(main);
	return wanted ? exactFilter(wanted.filter(isOther)) : joinHidden(main, hidden.filter(isOther));
}

/** Whether a value can be named in a filter. */
export function isNameable(value: string): boolean {
	return value.length <= MAX_CHOICE_LENGTH && !value.includes("\n");
}

/** Gives nothing for a filter that is only half typed, as every row is shown until it makes sense. */
function testFor(type: ColumnType, filter: string): Test | undefined {
	const { main, hidden } = splitHidden(filter);
	const [isHiding, wanted] = splitHiding(main);
	const finds = wanted === "" ? undefined : findingTest(type, wanted);
	if (hidden.length === 0) {
		return finds && isHiding ? (cell) => !finds(cell) : finds;
	}
	const unwanted = new Set(hidden);
	return (cell) => !unwanted.has(textOf(cell)) && (!finds || finds(cell) !== isHiding);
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

const NAME = /^(?:properties\.)?(?:full[ _-]?)?(?:name|title|label)$/iu;
const ID_WORD = /(?:^|[ ._-])(?:id|uuid|guid|key|code|index)$/iu;
/** Capitals matter here, or it would find one in "paid". */
const ID_ENDING = /[a-z]I[Dd]$/u;

/** The column that says what each row is called, or -1. */
export function nameColumn(columns: Array<Column>): number {
	return columns.findIndex(({ name }) => NAME.test(name));
}

/**
 * The column to keep in sight when nobody has chosen one. That is the first, unless it only holds
 * IDs and another says what the rows are called.
 */
export function usualPinned(columns: Array<Column>, shown: Array<number>): number {
	const [first = -1] = shown;
	const named = nameColumn(columns);
	const { name = "" } = columns[first] ?? {};
	const isId = ID_WORD.test(name) || ID_ENDING.test(name);
	return isId && shown.includes(named) ? named : first;
}
