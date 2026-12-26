/** Downloads a data file and turns it into tables. Runs in the background threads. */
import { guessFormat } from "./format.ts";
import type { DataFormat } from "./format.ts";
import type { FileRequest, LoadErrorCode } from "./protocol.ts";
import { readTables } from "./tables.ts";
import type { Table } from "./tables.ts";

const MAX_BYTES = 100 * 1024 * 1024;
const MEASURE_AFTER_MS = 300;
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

function codeFor(status: number, hasToken: boolean): LoadErrorCode {
	if (status === 401 && hasToken) {
		return "bad_token";
	}
	return status === 404 ? "not_found" : "refused";
}

/** Says how much has arrived, and how much there is once that is known. */
type OnProgress = (bytes: number, total?: number) => void;

function toSize(text: string | null): number | undefined {
	const size = Number(text);
	return size > 0 ? size : undefined;
}

/**
 * Asks how big a file is. Most sites compress what they send and only give the smaller size, but
 * browsers ask for part of a file uncompressed, so asking for a part that is all of it gives the
 * full size. HEAD means none of it is sent.
 */
async function measure(url: string, headers?: Record<string, string>): Promise<number | undefined> {
	try {
		const { ok, headers: found } = await fetch(url, {
			method: "HEAD",
			headers: { ...headers, Range: "bytes=0-" },
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
		return ok ? toSize(found.get("content-length")) : undefined;
	} catch {
		return undefined;
	}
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
		code = codeFor(response.status, headers !== undefined);
		if (code !== "not_found") {
			break;
		}
	}
	throw new LoadError(code);
}

async function download(files: Array<FileRequest>, onProgress?: OnProgress): Promise<Download> {
	const response = await request(files);
	if (!response.body) {
		throw new LoadError("refused");
	}

	// GitLab says how big the file is. Others are asked, if it is taking long enough to matter.
	let total = toSize(response.headers.get("x-gitlab-size"));
	const isUnknown = onProgress !== undefined && total === undefined;
	const { headers } = files.find(({ url }) => url === response.url) ?? {};
	const timer = isUnknown
		? setTimeout(() => {
				void measure(response.url, headers).then((size) => {
					total = size;
				});
			}, MEASURE_AFTER_MS)
		: undefined;

	const chunks: Array<Uint8Array<ArrayBuffer>> = [];
	const reader = response.body.getReader();
	let bytes = 0;
	for (;;) {
		// Each chunk has to arrive before the next can be asked for.
		const { done, value } = await reader.read();
		if (done) {
			clearTimeout(timer);
			onProgress?.(bytes, bytes);
			break;
		}
		bytes += value.byteLength;
		if (Math.max(bytes, total ?? 0) > MAX_BYTES) {
			clearTimeout(timer);
			await reader.cancel();
			throw new LoadError("too_large");
		}
		chunks.push(value);
		onProgress?.(bytes, total);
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
	onProgress?: OnProgress,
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
