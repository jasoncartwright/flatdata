/**
 * The background thread. It downloads a file, parses it and keeps the rows, handing the page
 * only the few it is about to draw. That keeps scrolling smooth however long the file is.
 */
import { arrange, describeColumns } from "./columns.ts";
import type { Column } from "./columns.ts";
import { guessFormat } from "./format.ts";
import type { DataFormat } from "./format.ts";
import type { LoadErrorCode, Reply, Request } from "./protocol.ts";
import { readTables } from "./tables.ts";
import type { Cell, Table } from "./tables.ts";

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_CELL = 300;
const WEB_PAGE = /^\s*<(?:!doctype html|html)\b/iu;
const LFS_POINTER = "version https://git-lfs.github.com/spec/";

const tables: Array<{ table: Table; columns: Array<Column> }> = [];
let shown: { version: number; table: Table; order: Array<number> } | undefined;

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

async function download(url: string): Promise<Download> {
	let response: Response;
	try {
		response = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" });
	} catch {
		// Browsers don't say whether the site was down or doesn't let other sites read it.
		throw new LoadError("blocked");
	}
	if (!response.ok || !response.body) {
		throw new LoadError(response.status === 404 ? "not_found" : "refused");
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
		send({ type: "progress", bytes });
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

async function load(url: string, format?: DataFormat): Promise<void> {
	const { bytes, text, contentType } = await download(url);
	if (text.startsWith(LFS_POINTER)) {
		throw new LoadError("stored_elsewhere");
	}
	if (WEB_PAGE.test(text)) {
		throw new LoadError("web_page");
	}
	try {
		for (const table of readTables(text, format ?? guessFormat(contentType, text))) {
			tables.push({ table, columns: describeColumns(table) });
		}
	} catch (error) {
		throw new LoadError("unreadable", error instanceof Error ? error.message : "");
	}
	send({
		type: "loaded",
		bytes,
		tabs: tables.map(({ table, columns }) => ({
			name: table.name,
			rowCount: table.rows.length,
			columns,
		})),
	});
}

function shorten(cell: Cell): Cell {
	return typeof cell === "string" && cell.length > MAX_CELL ? `${cell.slice(0, MAX_CELL)}…` : cell;
}

function answer(request: Exclude<Request, { type: "load" }>): void {
	if (request.type === "arrange") {
		const { version, arrangement } = request;
		const chosen = tables[arrangement.tab];
		if (chosen) {
			const order = arrange(chosen.table, chosen.columns, arrangement);
			shown = { version, table: chosen.table, order };
			send({ type: "arranged", version, count: order.length });
		}
		return;
	}
	if (shown?.version !== request.version) {
		return;
	}
	const { table, order, version } = shown;
	const rowAt = (position: number): Array<Cell> => table.rows[position] ?? [];
	if (request.type === "row") {
		const { index } = request;
		send({ type: "row", version, index, row: rowAt(order[index] ?? -1) });
		return;
	}
	const { block, start, end } = request;
	const rows = order.slice(start, end).map((position) => rowAt(position).map(shorten));
	send({ type: "rows", version, block, rows });
}

self.addEventListener("message", (event: MessageEvent<Request>) => {
	const request = event.data;
	if (request.type !== "load") {
		answer(request);
		return;
	}
	load(request.url, request.format).catch((error: unknown) => {
		const isKnown = error instanceof LoadError;
		send({
			type: "failed",
			code: isKnown ? error.code : "unreadable",
			detail: error instanceof Error ? error.message : undefined,
		});
	});
});
