/** Finds what changed between two versions of a table. */
import { isEmpty, textOf } from "./columns.ts";
import type { Cell, Table } from "./tables.ts";

export type ChangeKind = "added" | "removed" | "changed";

export interface RowChange {
	kind: ChangeKind;
	/** For changed rows, what each changed cell held before, by column position. */
	before?: Map<number, Cell>;
}

export interface ComparisonSummary {
	counts: Record<ChangeKind, number>;
	addedColumns: Array<string>;
	removedColumns: Array<string>;
	/** The columns that say which row is which. Empty when whole rows had to be compared. */
	matchedBy: Array<string>;
}

export interface Comparison extends ComparisonSummary {
	/** The newer table, with removed rows put back where they were. */
	table: Table;
	/** One for each row in the table. Rows that stayed the same have none. */
	changes: Array<RowChange | undefined>;
}

/** Where a column sits in each version. */
interface Shared {
	name: string;
	before: number;
	after: number;
}

type Rows = Array<Array<Cell>>;

const ID_NAME = /^(?:id|key|uuid|guid|slug|code)$|(?:^|[^a-z])(?:id|key|uuid|code)$|[a-z]Id$/u;
/** At least this share of rows has to match for a column to be trusted to tell rows apart. */
const MIN_MATCHED = 0.5;
const MAX_PAIRED = 8;
const SEPARATOR = "\u0000";

function keyOf(row: Array<Cell>, positions: Array<number>): string {
	return positions.length === 1
		? textOf(row[positions[0] ?? 0])
		: positions.map((position) => textOf(row[position])).join(SEPARATOR);
}

/** Returns nothing as soon as two rows share a key, or a row has none. */
function uniqueKeys(rows: Rows, positions: Array<number>): Set<string> | undefined {
	const keys = new Set<string>();
	for (const row of rows) {
		const isMissing = positions.some((position) => isEmpty(row[position]));
		const key = keyOf(row, positions);
		if (isMissing || keys.has(key)) {
			return undefined;
		}
		keys.add(key);
	}
	return keys;
}

/** Counts the rows found in both versions, or nothing when the columns can't tell rows apart. */
function matchCount(before: Rows, after: Rows, columns: Array<Shared>): number | undefined {
	const newKeys = uniqueKeys(
		after,
		columns.map((column) => column.after),
	);
	const oldKeys =
		newKeys &&
		uniqueKeys(
			before,
			columns.map((column) => column.before),
		);
	if (!newKeys || !oldKeys) {
		return undefined;
	}
	let count = 0;
	for (const key of oldKeys) {
		count += newKeys.has(key) ? 1 : 0;
	}
	return count;
}

function chooseBest(before: Rows, after: Rows, options: Array<Array<Shared>>): Array<Shared> {
	const needed = Math.min(before.length, after.length) * MIN_MATCHED;
	let best: Array<Shared> = [];
	let bestScore = -1;
	for (const columns of options) {
		const count = matchCount(before, after, columns);
		if (count !== undefined && count >= needed) {
			// Between columns that match equally well, one that looks like an ID wins.
			const score = count + (columns.some(({ name }) => ID_NAME.test(name)) ? 0.5 : 0);
			if (score > bestScore) {
				best = columns;
				bestScore = score;
			}
		}
	}
	return best;
}

/** Picks the column that says which row is which, then tries pairs, such as country and year. */
function findKey(before: Rows, after: Rows, shared: Array<Shared>): Array<Shared> {
	const single = chooseBest(
		before,
		after,
		shared.map((column) => [column]),
	);
	if (single.length > 0) {
		return single;
	}
	const first = shared.slice(0, MAX_PAIRED);
	const pairs = first.flatMap((one, index) => first.slice(index + 1).map((two) => [one, two]));
	return chooseBest(before, after, pairs);
}

/** Names the columns that tell a table's rows apart, trying the ones suggested first. */
export function ownKey(
	{ columns, rows }: Table,
	suggested: Array<string> = [],
): Array<string> | undefined {
	const positions = suggested.map((name) => columns.indexOf(name));
	if (positions.length > 0 && !positions.includes(-1) && uniqueKeys(rows, positions)) {
		return suggested;
	}
	const shared = columns.map((name, index) => ({ name, before: index, after: index }));
	const key = findKey(rows, rows, shared);
	return key.length === 0 ? undefined : key.map(({ name }) => name);
}

/** Rows that share a key are told apart by their order. */
function numberedKeys(rows: Rows, positions: Array<number>): Array<string> {
	const seen = new Map<string, number>();
	return rows.map((row) => {
		const key = keyOf(row, positions);
		const copy = seen.get(key) ?? 0;
		seen.set(key, copy + 1);
		return copy === 0 ? key : `${key}${SEPARATOR}${SEPARATOR}${String(copy)}`;
	});
}

function changedCells(
	oldRow: Array<Cell>,
	newRow: Array<Cell>,
	shared: Array<Shared>,
): Map<number, Cell> | undefined {
	let changed: Map<number, Cell> | undefined;
	for (const { before, after } of shared) {
		const cell = oldRow[before];
		if (cell !== newRow[after] && textOf(cell) !== textOf(newRow[after])) {
			changed ??= new Map();
			changed.set(after, cell ?? null);
		}
	}
	return changed;
}

/**
 * Compares two versions. Rows are matched by the given column, by whole rows when it is empty,
 * and by whichever columns work best when it is left out.
 */
export function compareTables(before: Table, after: Table, matchBy?: string): Comparison {
	const oldPositions = new Map(before.columns.map((name, index) => [name, index]));
	const shared = after.columns.flatMap((name, index): Array<Shared> => {
		const old = oldPositions.get(name);
		return old === undefined ? [] : [{ name, before: old, after: index }];
	});
	const chosen =
		matchBy === undefined
			? findKey(before.rows, after.rows, shared)
			: shared.filter(({ name }) => name === matchBy);
	const key = chosen.length > 0 ? chosen : shared;

	const newPositions = new Map(
		numberedKeys(
			after.rows,
			key.map((column) => column.after),
		).map((value, index) => [value, index]),
	);
	const changes = after.rows.map((): RowChange | undefined => ({ kind: "added" }));
	const counts = { added: after.rows.length, removed: 0, changed: 0 };
	// Removed rows go back in after the row they used to follow.
	const removed = new Map<number, Rows>();
	let previous = -1;
	const oldKeys = numberedKeys(
		before.rows,
		key.map((column) => column.before),
	);
	for (const [index, oldRow] of before.rows.entries()) {
		const position = newPositions.get(oldKeys[index] ?? "");
		if (position === undefined) {
			const row: Array<Cell> = after.columns.map(() => null);
			for (const column of shared) {
				row[column.after] = oldRow[column.before] ?? null;
			}
			const group = removed.get(previous);
			if (group) {
				group.push(row);
			} else {
				removed.set(previous, [row]);
			}
			counts.removed += 1;
		} else {
			previous = position;
			counts.added -= 1;
			const cells = changedCells(oldRow, after.rows[position] ?? [], shared);
			counts.changed += cells ? 1 : 0;
			changes[position] = cells && { kind: "changed", before: cells };
		}
	}

	const merged: { rows: Rows; changes: Array<RowChange | undefined> } = { rows: [], changes: [] };
	const putBack = (position: number): void => {
		for (const row of removed.get(position) ?? []) {
			merged.rows.push(row);
			merged.changes.push({ kind: "removed" });
		}
	};
	putBack(-1);
	for (const [index, row] of after.rows.entries()) {
		merged.rows.push(row);
		merged.changes.push(changes[index]);
		putBack(index);
	}

	const newNames = new Set(after.columns);
	return {
		table: { ...after, rows: merged.rows },
		changes: merged.changes,
		counts,
		addedColumns: after.columns.filter((name) => !oldPositions.has(name)),
		removedColumns: before.columns.filter((name) => !newNames.has(name)),
		matchedBy: chosen.map(({ name }) => name),
	};
}
