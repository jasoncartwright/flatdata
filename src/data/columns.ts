/** Works out what each column holds, and sorts and filters by it. */
import type { Sort } from "../view.ts";
import type { Cell, Table } from "./tables.ts";

export type ColumnType = "text" | "number" | "date";

export interface Column {
	name: string;
	type: ColumnType;
	/** Longest value in a sample of rows, in characters. */
	length: number;
}

const NUMBER =
	/^[+-]?(?:(?:0|[1-9]\d{0,14}|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const DATE =
	/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/u;
const HAS_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/u;
const BOUND = /^(?<year>\d{4})(?:-(?<month>\d{1,2})(?:-(?<day>\d{1,2}))?)?$/u;
const EPOCH_MS = /^-?\d{5,}$/u;
const WIDTH_SAMPLE = 200;

export function isEmpty(cell: Cell | undefined): cell is null | undefined | "" {
	return cell === null || cell === undefined || cell === "";
}

function toNumber(cell: Cell): number {
	if (typeof cell === "number") {
		return cell;
	}
	return typeof cell === "string" && NUMBER.test(cell.trim())
		? Number(cell.replaceAll(",", ""))
		: Number.NaN;
}

function toTime(cell: Cell): number {
	if (typeof cell !== "string" || !DATE.test(cell)) {
		return Number.NaN;
	}
	// Times with no zone are all read as UTC, so they compare the same for everyone.
	const iso = cell.replace(" ", "T");
	return Date.parse(iso.length === 10 || HAS_ZONE.test(iso.slice(10)) ? iso : `${iso}Z`);
}

const CONVERT = { number: toNumber, date: toTime };

function typeOf(rows: Array<Array<Cell>>, index: number): ColumnType {
	for (const type of ["number", "date"] as const) {
		let hasValue = false;
		const isMatch = rows.every((row) => {
			const cell = row[index];
			if (isEmpty(cell)) {
				return true;
			}
			hasValue = true;
			return !Number.isNaN(CONVERT[type](cell));
		});
		if (isMatch && hasValue) {
			return type;
		}
	}
	return "text";
}

export function describeColumns({ columns, rows }: Table): Array<Column> {
	const step = Math.max(1, Math.floor(rows.length / WIDTH_SAMPLE));
	return columns.map((name, index) => {
		let length = 0;
		for (let at = 0; at < rows.length; at += step) {
			const cell = rows[at]?.[index];
			length = Math.max(length, isEmpty(cell) ? 0 : String(cell).length);
		}
		return { name, type: typeOf(rows, index), length };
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

function testFor(type: ColumnType, filter: string): Test {
	if (type === "text") {
		const wanted = filter.toLowerCase();
		return (cell) => !isEmpty(cell) && String(cell).toLowerCase().includes(wanted);
	}
	const [low, high] = splitRange(filter);
	const toBound = (text: string, isUpper: boolean): number =>
		type === "date" ? dateBound(text, isUpper) : toNumber(text);
	// A half-typed bound such as "-" is ignored until it makes sense.
	const from = toBound(low, false);
	const to = toBound(high, true);
	const min = Number.isNaN(from) ? -Infinity : from;
	const max = Number.isNaN(to) ? Infinity : to;
	if (min === -Infinity && max === Infinity) {
		return () => true;
	}
	return (cell) => {
		if (isEmpty(cell)) {
			return false;
		}
		const value = CONVERT[type](cell);
		return value >= min && value <= max;
	};
}

/** Returns the positions of the rows to show, in the order to show them. */
export function arrange(
	{ rows }: Table,
	columns: Array<Column>,
	{ sort, filters }: { sort?: Sort; filters: Record<string, string> },
): Array<number> {
	const tests = columns.flatMap(({ name, type }, index) => {
		const filter = Object.hasOwn(filters, name) ? filters[name] : undefined;
		return filter ? [{ index, test: testFor(type, filter) }] : [];
	});
	const order: Array<number> = [];
	for (const [position, row] of rows.entries()) {
		if (tests.every(({ index, test }) => test(row[index]))) {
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
	if (type === "text") {
		const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
		const keys = new Map(filled.map((position) => [position, String(rows[position]?.[sorted])]));
		filled.sort((a, b) => direction * collator.compare(keys.get(a) ?? "", keys.get(b) ?? ""));
	} else {
		const convert = CONVERT[type];
		const keys = new Map(
			filled.map((position) => [position, convert(rows[position]?.[sorted] ?? null)]),
		);
		filled.sort((a, b) => direction * ((keys.get(a) ?? 0) - (keys.get(b) ?? 0)));
	}
	// Rows with nothing to sort by go last, whichever way the column is sorted.
	return [...filled, ...empty];
}
