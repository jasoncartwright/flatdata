/** Writes the rows being shown back out as a file. */
import type { Column } from "./columns.ts";
import { CONVERT, isEmpty } from "./columns.ts";
import type { RowChange } from "./compare.ts";
import { uniqueNames } from "./headings.ts";
import type { Cell } from "./tables.ts";

export type ExportFormat = "csv" | "json";

export interface ExportRow {
	cells: Array<Cell>;
	change?: RowChange;
}

const CHUNK = 5000;
const TYPES: Record<ExportFormat, string> = { csv: "text/csv", json: "application/json" };

function quote(cell: Cell | undefined): string {
	const text = isEmpty(cell) ? "" : String(cell);
	return /[",\r\n]|^\s|\s$/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** CSV holds only text, so numbers get their type back in JSON. */
function typed(cell: Cell | undefined, column: Column): Cell {
	if (isEmpty(cell)) {
		return null;
	}
	return column.type === "number" ? CONVERT.number(cell) : cell;
}

export function exportRows(
	format: ExportFormat,
	columns: Array<Column>,
	rows: Iterable<ExportRow>,
	hasChanges: boolean,
): Blob {
	// Built in pieces, as one string can't hold the largest files.
	const parts: Array<string> = [];
	let lines: Array<string> = [];
	const isCsv = format === "csv";
	const own = columns.map(({ name }) => name);
	// The file can have a column called Change already.
	const label = uniqueNames([...own, "Change"], own.length + 1).at(-1) ?? "";
	const names = [...(hasChanges ? [label] : []), ...own];
	if (isCsv) {
		lines.push(names.map(quote).join(","));
	}
	for (const { cells, change } of rows) {
		const kind = change?.kind ?? "same";
		if (isCsv) {
			const values = columns.map((_, index) => quote(cells[index]));
			lines.push([...(hasChanges ? [kind] : []), ...values].join(","));
		} else {
			const values = columns.map((column, index): [string, Cell] => [
				column.name,
				typed(cells[index], column),
			]);
			const fields = [...(hasChanges ? [[label, kind] as const] : []), ...values];
			lines.push(JSON.stringify(Object.fromEntries(fields)));
		}
		if (lines.length >= CHUNK) {
			parts.push(lines.join(isCsv ? "\r\n" : ",\n"));
			lines = [];
		}
	}
	if (lines.length > 0) {
		parts.push(lines.join(isCsv ? "\r\n" : ",\n"));
	}
	const pieces = parts.flatMap((part, index) =>
		index === 0 ? [part] : [isCsv ? "\r\n" : ",\n", part],
	);
	return new Blob(isCsv ? [...pieces, "\r\n"] : ["[\n", ...pieces, "\n]\n"], {
		type: TYPES[format],
	});
}
