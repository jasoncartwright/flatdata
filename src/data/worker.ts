/**
 * The background thread. It downloads a file, parses it and keeps the rows, handing the page
 * only the few it is about to draw. That keeps scrolling smooth however long the file is.
 */
import { countShown, drawChart, summarise } from "./charts.ts";
import type { Chart } from "./charts.ts";
import { arrange, countDistinct, describeColumns } from "./columns.ts";
import type { Column } from "./columns.ts";
import { compareTables } from "./compare.ts";
import type { RowChange } from "./compare.ts";
import { exportRows } from "./export.ts";
import { guessFormat } from "./format.ts";
import type { DataFormat } from "./format.ts";
import type {
	Arrangement,
	FileRequest,
	LoadErrorCode,
	Reply,
	Request,
	TabInfo,
} from "./protocol.ts";
import { readTables } from "./tables.ts";
import type { Cell, Table } from "./tables.ts";

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_CELL = 300;
const WEB_PAGE = /^\s*<(?:!doctype html|html)\b/iu;
const LFS_POINTER = "version https://git-lfs.github.com/spec/";

interface Sheet {
	table: Table;
	columns: Array<Column>;
	/** Set on a comparison, one for each row. */
	changes?: Array<RowChange | undefined>;
	charts: Map<number, Chart | undefined>;
	counts: Map<number, number>;
}

const sheets: Array<Sheet> = [];
let compared: { tab: number; sheet: Sheet } | undefined;
let earlier: { url: string; tables: Array<Table> } | undefined;
let fileFormat: DataFormat | undefined;
let shown: { version: number; sheet: Sheet; order: Array<number> } | undefined;

class LoadError extends Error {
	readonly code: LoadErrorCode;

	constructor(code: LoadErrorCode, detail = "") {
		super(detail);
		this.name = "LoadError";
		this.code = code;
	}
}

function send(reply: Reply): void {
	self.postMessage(reply);
}

interface Download {
	bytes: number;
	text: string;
	contentType: string;
}

function codeFor(status: number): LoadErrorCode {
	if (status === 401) {
		return "bad_token";
	}
	return status === 404 ? "not_found" : "refused";
}

/** Tries each place in turn, moving on only when the file isn't there. */
async function request(files: Array<FileRequest>): Promise<Response> {
	let code: LoadErrorCode = "not_found";
	for (const { url, headers } of files) {
		let response: Response;
		try {
			response = await fetch(url, {
				headers,
				credentials: "omit",
				referrerPolicy: "no-referrer",
			});
		} catch {
			// Browsers don't say whether the site was down or doesn't let other sites read it.
			throw new LoadError("blocked");
		}
		if (response.ok) {
			return response;
		}
		code = codeFor(response.status);
		if (code !== "not_found") {
			break;
		}
	}
	throw new LoadError(code);
}

async function download(
	files: Array<FileRequest>,
	onProgress?: (bytes: number) => void,
): Promise<Download> {
	const response = await request(files);
	if (!response.body) {
		throw new LoadError("refused");
	}

	const chunks: Array<Uint8Array<ArrayBuffer>> = [];
	const reader = response.body.getReader();
	let bytes = 0;
	for (;;) {
		// Each chunk has to arrive before the next can be asked for.
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		bytes += value.byteLength;
		if (bytes > MAX_BYTES) {
			await reader.cancel();
			throw new LoadError("too_large");
		}
		chunks.push(value);
		onProgress?.(bytes);
	}

	const buffer = await new Blob(chunks).arrayBuffer();
	return {
		bytes,
		text: decodeText(buffer),
		contentType: response.headers.get("content-type") ?? "",
	};
}

function decodeText(buffer: ArrayBuffer): string {
	const [first, second] = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
	if ((first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff)) {
		return new TextDecoder(first === 0xff ? "utf-16le" : "utf-16be").decode(buffer);
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
	} catch {
		// Older spreadsheet exports are usually Windows-1252.
		return new TextDecoder("windows-1252").decode(buffer);
	}
}

async function read(
	files: Array<FileRequest>,
	onProgress?: (bytes: number) => void,
): Promise<{ bytes: number; tables: Array<Table> }> {
	const { bytes, text, contentType } = await download(files, onProgress);
	if (text.startsWith(LFS_POINTER)) {
		throw new LoadError("stored_elsewhere");
	}
	if (WEB_PAGE.test(text)) {
		throw new LoadError("web_page");
	}
	try {
		return { bytes, tables: readTables(text, fileFormat ?? guessFormat(contentType, text)) };
	} catch (error) {
		throw new LoadError("unreadable", error instanceof Error ? error.message : "");
	}
}

function toSheet(table: Table, changes?: Sheet["changes"]): Sheet {
	return { table, columns: describeColumns(table), changes, charts: new Map(), counts: new Map() };
}

function describeSheet({ table, columns }: Sheet): TabInfo {
	return { name: table.name, rowCount: table.rows.length, columns };
}

async function load(files: Array<FileRequest>): Promise<void> {
	const { bytes, tables } = await read(files, (soFar) => {
		send({ type: "progress", bytes: soFar });
	});
	sheets.push(...tables.map((table) => toSheet(table)));
	send({ type: "loaded", bytes, tabs: sheets.map(describeSheet) });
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
	const url = files[0]?.url ?? "";
	if (earlier?.url !== url) {
		const { tables } = await read(files);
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
	const { tab, only, isCompared } = arrangement;
	const sheet = isCompared && compared?.tab === tab ? compared.sheet : sheets[tab];
	if (sheet) {
		const { table, columns, changes } = sheet;
		const order = arrange(
			table,
			columns,
			arrangement,
			only && ((position) => changes?.[position]?.kind === only),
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

function countFor({ table, counts }: Sheet, index: number): number {
	const count = counts.get(index) ?? countDistinct(table, index);
	counts.set(index, count);
	return count;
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
		const { index } = request;
		const position = order[index] ?? -1;
		send({ type: "row", version, index, row: rowAt(position), change: changes?.[position] });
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
	} else if (request.type === "export") {
		const rows = order.map((position) => ({ cells: rowAt(position), change: changes?.[position] }));
		const blob = exportRows(request.format, columns, rows, changes !== undefined);
		send({ type: "exported", version, format: request.format, blob });
	}
}

self.addEventListener("message", (event: MessageEvent<Request>) => {
	const message = event.data;
	if (message.type === "load") {
		fileFormat = message.format;
		load(message.files).catch((error: unknown) => {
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
