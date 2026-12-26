/** Summarises a column: a small chart for its heading, and the full figures behind it. */
import { compareValues, CONVERT, isEmpty } from "./columns.ts";
import type { Column, ValueCount } from "./columns.ts";
import type { Cell, Table } from "./tables.ts";

export interface Bar {
	/** The value this bar counts, or the lowest of them. */
	from: string | number;
	/** The highest. Absent when the bar counts a single value. */
	to?: number;
	/** Rows in the whole file, and in what is shown now. */
	all: number;
	shown: number;
}

export interface Summary {
	filled: number;
	empty: number;
	distinct: number;
	/** The most common values first. */
	common: Array<ValueCount>;
	/** For numbers, and for dates as milliseconds. */
	range?: { min: number; max: number; mean: number; median: number };
}

/** The bar each row falls in. Rows with nothing to count are in none. */
export interface Chart {
	labels: Array<Omit<Bar, "all" | "shown">>;
	barOf: Uint8Array;
	all: Array<number>;
}

const MAX_BARS = 24;
const NO_BAR = 255;
const MAX_COMMON = 10;

function numbersIn({ rows }: Table, index: number, type: "number" | "date"): Float64Array {
	const convert = CONVERT[type];
	return Float64Array.from(rows, (row) => {
		const cell = row[index];
		return isEmpty(cell) ? Number.NaN : convert(cell);
	});
}

function countBars(barOf: Uint8Array, count: number): Array<number> {
	const totals = Array.from({ length: count }, () => 0);
	for (const bar of barOf) {
		if (bar !== NO_BAR) {
			totals[bar] = (totals[bar] ?? 0) + 1;
		}
	}
	return totals;
}

/** Returns nothing for text with too many different values to draw. */
export function drawChart(table: Table, column: Column, index: number): Chart | undefined {
	const { type, values } = column;
	const { rows } = table;
	if (values) {
		// Text runs from the most common value to the least. Numbers and dates keep their own order.
		const ordered = type === "text" ? values : values.toSorted(compareValues);
		const positions = new Map(ordered.map(({ value }, position) => [value, position]));
		const barOf = Uint8Array.from(rows, (row) => {
			const cell = row[index];
			return positions.get(isEmpty(cell) ? "" : String(cell)) ?? NO_BAR;
		});
		const labels = ordered.map(({ value }) => ({ from: value }));
		return { labels, barOf, all: countBars(barOf, labels.length) };
	}
	if (type === "text") {
		return undefined;
	}

	const numbers = numbersIn(table, index, type);
	let min = Infinity;
	let max = -Infinity;
	let isWhole = true;
	for (const value of numbers) {
		if (!Number.isNaN(value)) {
			min = Math.min(min, value);
			max = Math.max(max, value);
			isWhole &&= Number.isInteger(value);
		}
	}
	if (!Number.isFinite(min) || !Number.isFinite(max - min) || min === max) {
		return undefined;
	}
	const isStepped = isWhole && max - min < MAX_BARS;
	const count = isStepped ? max - min + 1 : MAX_BARS;
	const width = isStepped ? 1 : (max - min) / count;
	const barOf = Uint8Array.from(numbers, (value) =>
		Number.isNaN(value) ? NO_BAR : Math.min(count - 1, Math.floor((value - min) / width)),
	);
	// Bars are named after the values in them, so that filtering by one finds exactly its rows.
	const lowest = Array.from({ length: count }, (_, bar) => min + (bar + 1) * width);
	const highest = Array.from({ length: count }, (_, bar) => min + bar * width);
	for (const [position, bar] of barOf.entries()) {
		if (bar !== NO_BAR) {
			const value = numbers[position] ?? 0;
			lowest[bar] = Math.min(lowest[bar] ?? value, value);
			highest[bar] = Math.max(highest[bar] ?? value, value);
		}
	}
	const labels = Array.from({ length: count }, (_, bar) => {
		const from = lowest[bar] ?? min;
		const to = highest[bar] ?? max;
		return isStepped || from === to ? { from: isStepped ? min + bar : from } : { from, to };
	});
	return { labels, barOf, all: countBars(barOf, count) };
}

export function countShown({ labels, barOf, all }: Chart, order: Array<number>): Array<Bar> {
	const shown = Array.from(labels, () => 0);
	for (const position of order) {
		const bar = barOf[position] ?? NO_BAR;
		if (bar !== NO_BAR) {
			shown[bar] = (shown[bar] ?? 0) + 1;
		}
	}
	return labels.map((label, bar) => ({ ...label, all: all[bar] ?? 0, shown: shown[bar] ?? 0 }));
}

function rangeOf(cells: Array<Cell>, type: "number" | "date"): Summary["range"] {
	if (cells.length === 0) {
		return undefined;
	}
	const sorted = Float64Array.from(cells, CONVERT[type]).toSorted();
	const middle = Math.floor(sorted.length / 2);
	const upper = sorted[middle] ?? 0;
	const median = sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
	let total = 0;
	for (const value of sorted) {
		total += value;
	}
	return {
		min: sorted[0] ?? 0,
		max: sorted.at(-1) ?? 0,
		mean: total / sorted.length,
		median,
	};
}

/** Covers only the rows shown now. */
export function summarise(
	{ rows }: Table,
	{ type }: Column,
	index: number,
	order: Array<number>,
): Summary {
	const counts = new Map<string, number>();
	const filled: Array<Cell> = [];
	for (const position of order) {
		const cell = rows[position]?.[index];
		if (!isEmpty(cell)) {
			filled.push(cell);
			const value = String(cell);
			counts.set(value, (counts.get(value) ?? 0) + 1);
		}
	}
	const common: Array<ValueCount> = [];
	// Keeping a short list in order is much quicker than sorting every value in a long column.
	for (const [value, count] of counts) {
		if (common.length < MAX_COMMON || count > (common.at(-1)?.count ?? 0)) {
			const at = common.findIndex((other) => other.count < count);
			common.splice(at === -1 ? common.length : at, 0, { value, count });
			common.length = Math.min(common.length, MAX_COMMON);
		}
	}
	return {
		filled: filled.length,
		empty: order.length - filled.length,
		distinct: counts.size,
		common,
		range: type === "text" ? undefined : rangeOf(filled, type),
	};
}
