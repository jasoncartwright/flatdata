/** What the history of a file is made of: how two versions differ, and one row in one version. */
import type { ChangeKind, Comparison } from "./compare.ts";
import { textOf } from "./columns.ts";
import type { DataFormat } from "./format.ts";
import type { FileRequest, LoadErrorCode } from "./protocol.ts";
import type { Cell, Table } from "./tables.ts";

/** The values that pick out one row, by column name. */
export type RowKey = Array<[column: string, value: string]>;

export interface Difference {
	counts: Record<ChangeKind, number>;
	/** The columns with changed cells, those with the most first. */
	columns: Array<string>;
	addedColumns: Array<string>;
	removedColumns: Array<string>;
}

export type RowState =
	| { kind: "found"; cells: Map<string, Cell> }
	| { kind: "absent" }
	/** This version lacks a column needed to pick out the row. */
	| { kind: "untraceable"; column: string };

interface VersionFile {
	id: number;
	/** The list to look at, for JSON files that hold several. */
	tab?: string;
	format?: DataFormat;
}

export type HistoryRequest =
	| (VersionFile & {
			type: "difference";
			before: Array<FileRequest>;
			after: Array<FileRequest>;
			matchBy?: string;
	  })
	| (VersionFile & { type: "row"; files: Array<FileRequest>; key: RowKey });

export type HistoryReply =
	| { type: "difference"; id: number; difference: Difference }
	| { type: "row"; id: number; row: RowState }
	| { type: "failed"; id: number; code: LoadErrorCode };

export function toDifference({
	table,
	changes,
	counts,
	addedColumns,
	removedColumns,
}: Comparison): Difference {
	const cells = new Map<number, number>();
	for (const change of changes) {
		for (const position of change?.before?.keys() ?? []) {
			cells.set(position, (cells.get(position) ?? 0) + 1);
		}
	}
	const columns = [...cells]
		.toSorted(([, a], [, b]) => b - a)
		.map(([position]) => table.columns[position] ?? "");
	return { counts, columns, addedColumns, removedColumns };
}

export function findRow({ columns, rows }: Table, key: RowKey): RowState {
	const wanted: Array<{ position: number; value: string }> = [];
	for (const [column, value] of key) {
		const position = columns.indexOf(column);
		if (position === -1) {
			return { kind: "untraceable", column };
		}
		wanted.push({ position, value });
	}
	const row = rows.find((cells) =>
		wanted.every(({ position, value }) => textOf(cells[position]) === value),
	);
	return row
		? {
				kind: "found",
				cells: new Map(columns.map((name, position) => [name, row[position] ?? null])),
			}
		: { kind: "absent" };
}
