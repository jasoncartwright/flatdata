/** Downloads a data file and turns it into tables. Runs in the background threads. */
import { guessFormat } from "./format.ts";
import type { DataFormat } from "./format.ts";
import type { FileRequest, LoadErrorCode } from "./protocol.ts";
import { readTables } from "./tables.ts";
import type { Table } from "./tables.ts";

const MAX_BYTES = 100 * 1024 * 1024;
const WEB_PAGE = /^\s*<(?:!doctype html|html)\b/iu;
const LFS_POINTER = "version https://git-lfs.github.com/spec/";

export class LoadError extends Error {
	readonly code: LoadErrorCode;

	constructor(code: LoadErrorCode, detail = "") {
		super(detail);
		this.name = "LoadError";
		this.code = code;
	}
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

export async function readFile(
	files: Array<FileRequest>,
	format?: DataFormat,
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
		return { bytes, tables: readTables(text, format ?? guessFormat(contentType, text)) };
	} catch (error) {
		throw new LoadError("unreadable", error instanceof Error ? error.message : "");
	}
}
