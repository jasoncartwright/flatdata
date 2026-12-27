/**
 * The background thread. It downloads a file, parses it and keeps the rows, handing the page
 * only the few it is about to draw. That keeps scrolling smooth however long the file is.
 */
import { countShown, drawChart, summarise } from "./charts.ts";
import type { Chart } from "./charts.ts";
import {
	arrange,
	countDistinct,
	countValues,
	describeColumns,
	suggestValues,
	textOf,
} from "./columns.ts";
import type { Column, ValueCount } from "./columns.ts";
import { compareTables, ownKey } from "./compare.ts";
import type { RowChange } from "./compare.ts";
import { exportRows } from "./export.ts";
import { findPlaces, placesFrom } from "./places.ts";
import type { Places } from "./places.ts";
import type {
	Arrangement,
	FileSource,
	OpenedZip,
	Reading,
	Reply,
	Request,
	RowPlace,
	TabInfo,
	ZipContents,
} from "./protocol.ts";
import type { RowKey } from "./history.ts";
import { ChoiceError, LoadError } from "./load-error.ts";
import { readFile } from "./read.ts";
import { columnsWith, rowSearch } from "./search.ts";
import type { Cell, Table } from "./tables.ts";

const MAX_CELL = 300;
/** Maps get slow with many more than this. */
const MAX_PLACES = 200_000;
/** Enough rows to tell which columns a search is finding, without holding up what comes next. */
const MAX_FOUND_IN = 20_000;

interface Sheet {
	table: Table;
	columns: Array<Column>;
	/** Set on a comparison, one for each row. */
	changes?: Array<RowChange | undefined>;
	charts: Map<number, Chart | undefined>;
	counts: Map<number, number>;
	/** Each value in the columns that have been typed in, or nothing if they rarely repeat. */
	values: Map<number, Array<ValueCount> | undefined>;
	/** The columns that tell rows apart, or none. Worked out when first needed. */
	key?: Array<string>;
	/** Where the rows seem to be. */
	places?: Places;
}

const sheets: Array<Sheet> = [];
let compared: { tab: number; sheet: Sheet } | undefined;
let earlier: { url: string; tables: Array<Table> } | undefined;
let reading: Reading = {};
let shown: { version: number; sheet: Sheet; order: Array<number> } | undefined;

function send(reply: Reply): void {
	self.postMessage(reply);
}

function toSheet(table: Table, changes?: Sheet["changes"]): Sheet {
	return {
		table,
		columns: describeColumns(table),
		changes,
		charts: new Map(),
		counts: new Map(),
		values: new Map(),
		places: findPlaces(table),
	};
}

function describeSheet({ table, columns, places }: Sheet): TabInfo {
	const { name, rows, totalRows, leftOut, sheet } = table;
	const hasPlaces = places !== undefined;
	return { name, rowCount: rows.length, columns, hasPlaces, totalRows, leftOut, sheet };
}

/** Hands back the zip file itself if it was downloaded and has another file to open. */
function toOpened({ files, name, buffer }: ZipContents, source: FileSource): OpenedZip {
	const isDone = source instanceof File || (files.length === 1 && files[0]?.name === name);
	return { files, name, file: isDone ? undefined : new File([buffer], "") };
}

async function load(files: FileSource): Promise<void> {
	const { bytes, tables, zip } = await readFile(files, reading, (soFar, total) => {
		send({ type: "progress", bytes: soFar, total });
	});
	sheets.push(...tables.map((table) => toSheet(table)));
	send({
		type: "loaded",
		bytes,
		tabs: sheets.map(describeSheet),
		zip: zip && toOpened(zip, files),
	});
}

/** Leaves room for the old value beside the new one. */
function widen({ table, columns, changes }: Sheet): void {
	for (const [position, change] of (changes ?? []).entries()) {
		for (const [index, before] of change?.before ?? []) {
			const column = columns[index];
			if (column) {
				const after = table.rows[position]?.[index];
				const length = String(before ?? "").length + String(after ?? "").length + 2;
				column.length = Math.max(column.length, length);
			}
		}
	}
}

async function compare({ files, tab, matchBy }: Extract<Request, { type: "compare" }>) {
	if (sheets[tab]?.table.totalRows !== undefined) {
		throw new LoadError("too_large_to_compare");
	}
	const url = files[0]?.url ?? "";
	if (earlier?.url !== url) {
		const { tables } = await readFile(files, reading, undefined, true);
		earlier = { url, tables };
	}
	const after = sheets[tab]?.table;
	const before = earlier.tables.find(({ name }) => name === after?.name);
	if (!after || !before) {
		send({ type: "compare_failed", tab, code: "no_such_list" });
		return;
	}
	const { table, changes, ...comparison } = compareTables(before, after, matchBy);
	const sheet = toSheet(table, changes);
	if (comparison.matchedBy.length > 0) {
		sheet.key = ownKey(table, comparison.matchedBy) ?? [];
	}
	widen(sheet);
	compared = { tab, sheet };
	send({ type: "compared", tab, info: describeSheet(sheet), comparison });
}

function shorten(cell: Cell): Cell {
	return typeof cell === "string" && cell.length > MAX_CELL ? `${cell.slice(0, MAX_CELL)}…` : cell;
}

function shortenChange(change: RowChange | undefined): RowChange | undefined {
	if (!change?.before) {
		return change;
	}
	const before = new Map([...change.before].map(([index, cell]) => [index, shorten(cell)]));
	return { ...change, before };
}

function show(version: number, arrangement: Arrangement): void {
	const { tab, only, search, isCompared } = arrangement;
	const sheet = isCompared && compared?.tab === tab ? compared.sheet : sheets[tab];
	if (sheet) {
		const { table, columns, changes } = sheet;
		const isFound = search === undefined ? undefined : rowSearch(search);
		const order = arrange(
			table,
			columns,
			arrangement,
			(position) =>
				(only === undefined || changes?.[position]?.kind === only) &&
				(isFound?.(table.rows[position] ?? []) ?? true),
		);
		shown = { version, sheet, order };
		send({ type: "arranged", version, count: order.length });
	}
}

/** Goes round to the other end when there are no more. */
function findChange(
	{ changes }: Sheet,
	order: Array<number>,
	from: number,
	step: 1 | -1,
): number | undefined {
	const { length } = order;
	const start = from < 0 && step === -1 ? length : from;
	for (let count = 1; count <= length; count += 1) {
		const index = (((start + step * count) % length) + length) % length;
		if (changes?.[order[index] ?? -1]) {
			return index;
		}
	}
	return undefined;
}

function chartFor(sheet: Sheet, index: number): Chart | undefined {
	const column = sheet.columns[index];
	if (column && !sheet.charts.has(index)) {
		sheet.charts.set(index, drawChart(sheet.table, column, index));
	}
	return sheet.charts.get(index);
}

function keyFor(sheet: Sheet, row: Array<Cell>): RowKey | undefined {
	const { table } = sheet;
	sheet.key ??= ownKey(table) ?? [];
	return sheet.key.length === 0
		? undefined
		: sheet.key.map((name) => [name, textOf(row[table.columns.indexOf(name)])]);
}

function countFor({ table, counts }: Sheet, index: number): number {
	const count = counts.get(index) ?? countDistinct(table, index);
	counts.set(index, count);
	return count;
}

function valuesFor({ table, values }: Sheet, index: number): Array<ValueCount> {
	if (!values.has(index)) {
		values.set(index, countValues(table, index));
	}
	return values.get(index) ?? [];
}

function sendPlaces(version: number, setting: string, sheet: Sheet, order: Array<number>): void {
	const { table, changes } = sheet;
	const found = (setting === "" ? undefined : placesFrom(table, setting)) ?? sheet.places;
	const places: Array<RowPlace> = [];
	let missing = 0;
	let isCut = false;
	for (const [index, position] of order.entries()) {
		const geometry = found?.read(table.rows[position] ?? []);
		if (!geometry) {
			missing += 1;
		} else if (places.length < MAX_PLACES) {
			places.push({ index, geometry, change: changes?.[position]?.kind });
		} else {
			isCut = true;
		}
	}
	send({ type: "places", version, columns: found?.columns, places, missing, isCut });
}

function answer(
	request: Extract<Request, { version: number }>,
	sheet: Sheet,
	order: Array<number>,
): void {
	const { version } = request;
	const { table, columns, changes } = sheet;
	const rowAt = (position: number): Array<Cell> => table.rows[position] ?? [];
	if (request.type === "rows") {
		const { block, start, end } = request;
		const positions = order.slice(start, end);
		send({
			type: "rows",
			version,
			block,
			rows: positions.map((position) => rowAt(position).map(shorten)),
			changes: changes && positions.map((position) => shortenChange(changes[position])),
		});
	} else if (request.type === "row") {
		const { index, isForMap } = request;
		const position = order[index] ?? -1;
		const row = rowAt(position);
		const change = changes?.[position];
		send({ type: "row", version, index, row, change, key: keyFor(sheet, row), isForMap });
	} else if (request.type === "places") {
		sendPlaces(version, request.setting, sheet, order);
	} else if (request.type === "step") {
		const index = findChange(sheet, order, request.from, request.step);
		const change = changes?.[order[index ?? -1] ?? -1];
		send({ type: "step", version, index, columns: [...(change?.before?.keys() ?? [])] });
	} else if (request.type === "chart") {
		const { column } = request;
		const chart = chartFor(sheet, column);
		if (chart) {
			send({ type: "chart", version, column, bars: countShown(chart, order) });
		} else {
			send({ type: "chart", version, column, distinct: countFor(sheet, column) });
		}
	} else if (request.type === "summary") {
		const column = columns[request.column];
		if (column) {
			const summary = summarise(table, column, request.column, order);
			send({ type: "summary", version, column: request.column, summary });
		}
	} else if (request.type === "suggest") {
		const { column, words, without } = request;
		const suggestions = suggestValues(valuesFor(sheet, column), words, without);
		send({ type: "suggested", version, column, words, suggestions });
	} else if (request.type === "found") {
		const rows = order.slice(0, MAX_FOUND_IN).map(rowAt);
		send({ type: "found", version, columns: columnsWith(request.search, rows) });
	} else if (request.type === "export") {
		const { only } = request;
		const rows = order.map((position) => {
			const cells = rowAt(position);
			return {
				cells: only?.map((index) => cells[index] ?? null) ?? cells,
				change: changes?.[position],
			};
		});
		const wanted = only?.flatMap((index) => columns[index] ?? []) ?? columns;
		const blob = exportRows(request.format, wanted, rows, changes !== undefined);
		send({ type: "exported", version, format: request.format, blob });
	}
}

self.addEventListener("message", (event: MessageEvent<Request>) => {
	const message = event.data;
	if (message.type === "load") {
		({ reading } = message);
		load(message.files).catch((error: unknown) => {
			if (error instanceof ChoiceError) {
				send({ type: "choose", zip: toOpened(error.zip, message.files) });
				return;
			}
			const isKnown = error instanceof LoadError;
			send({
				type: "failed",
				code: isKnown ? error.code : "unreadable",
				detail: error instanceof Error ? error.message : undefined,
			});
		});
	} else if (message.type === "compare") {
		compare(message).catch((error: unknown) => {
			const code = error instanceof LoadError ? error.code : "unreadable";
			send({ type: "compare_failed", tab: message.tab, code });
		});
	} else if (message.type === "arrange") {
		show(message.version, message.arrangement);
	} else if (shown?.version === message.version) {
		answer(message, shown.sheet, shown.order);
	}
});
