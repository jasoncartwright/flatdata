/** Downloads a data file and turns it into tables. Runs in the background threads. */
import { guessFormat } from "./format.ts";
import type { DataFormat } from "./format.ts";
import { gunzip, isGzipped } from "./gunzip.ts";
import { codeFor, LoadError } from "./load-error.ts";
import type { FileRequest, FileSource, LoadErrorCode } from "./protocol.ts";
import { measure, openRanged, RangedFile, toSize } from "./ranged-file.ts";
import type { OnProgress } from "./ranged-file.ts";
import { readTables } from "./tables.ts";
import type { Table } from "./tables.ts";

const MAX_BYTES = 100 * 1024 * 1024;
const MEASURE_AFTER_MS = 300;
const WEB_PAGE = /^\s*<(?:!doctype html|html)\b/iu;
/** How Parquet files start and end. */
const PARQUET_MARK = "PAR1";
/** As much of the end of a file as hyparquet starts by asking for. */
const PARQUET_TAIL = 512 * 1024;
/** How Excel files start, as they are zip files, and how older or locked ones do. */
const ZIP_MARK = "PK\u0003\u0004";
const OLD_EXCEL_MARK = "\u00D0\u00CF\u0011\u00E0";
const LFS_POINTER = "version https://git-lfs.github.com/spec/";

interface Download {
	bytes: number;
	buffer: ArrayBuffer;
	contentType: string;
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
				void measure({ url: response.url, headers }).then((size) => {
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

	return {
		bytes,
		buffer: await new Blob(chunks).arrayBuffer(),
		contentType: response.headers.get("content-type") ?? "",
	};
}

/** Reads a file on the visitor's own computer. */
async function readLocal(file: File, onProgress?: OnProgress): Promise<Download> {
	const { size: bytes, type: contentType } = file;
	if (bytes > MAX_BYTES) {
		throw new LoadError("too_large");
	}
	try {
		const buffer = await file.arrayBuffer();
		onProgress?.(bytes, bytes);
		return { bytes, buffer, contentType };
	} catch {
		// Browsers refuse to read folders, and files that have changed since they were chosen.
		throw new LoadError("gone");
	}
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

interface Contents {
	/** How much was downloaded. */
	bytes: number;
	/** How big that is once unzipped. */
	unzippedBytes: number;
	tables: Array<Table>;
}

async function openParquet(file: RangedFile, needsAll: boolean): Promise<Contents> {
	const { readParquet } = await import("./parquet.ts");
	try {
		const table = await readParquet(file, needsAll);
		return { bytes: file.bytes, unzippedBytes: file.bytes, tables: [table] };
	} catch (error) {
		if (error instanceof LoadError) {
			throw error;
		}
		throw new LoadError("unreadable", error instanceof Error ? error.message : "");
	}
}

async function openExcel(buffer: ArrayBuffer, isWhole: boolean): Promise<Omit<Contents, "bytes">> {
	const { readExcel } = await import("./excel.ts");
	try {
		return await readExcel(buffer, MAX_BYTES, isWhole);
	} catch (error) {
		if (error instanceof LoadError) {
			throw error;
		}
		throw new LoadError("unreadable", error instanceof Error ? error.message : "");
	}
}

function startsWith(buffer: ArrayBuffer, mark: string): boolean {
	const start = new Uint8Array(buffer, 0, Math.min(mark.length, buffer.byteLength));
	return String.fromCodePoint(...start) === mark;
}

/** Big Parquet files are read in part, unless all of it is needed. */
export async function readFile(
	files: FileSource,
	format?: DataFormat,
	onProgress?: OnProgress,
	needsAll = false,
): Promise<Contents> {
	if (format === "parquet") {
		const file = await openRanged(files, PARQUET_MARK, PARQUET_TAIL, onProgress);
		if (file) {
			return await openParquet(file, needsAll);
		}
	}
	const {
		bytes,
		buffer: sent,
		contentType,
	} = await (files instanceof File ? readLocal(files, onProgress) : download(files, onProgress));
	// Some sites have the browser unzip it on the way, so go by what arrived and not by its name.
	const buffer = isGzipped(sent) ? await gunzip(sent, MAX_BYTES) : sent;
	const unzippedBytes = buffer.byteLength;
	if ((format === undefined || format === "parquet") && startsWith(buffer, PARQUET_MARK)) {
		const contents = await openParquet(RangedFile.from(new Uint8Array(buffer)), needsAll);
		return { ...contents, bytes };
	}
	const isExcel = format === "xlsx" || format === "xlsx-whole";
	if (format === undefined || isExcel) {
		if (startsWith(buffer, ZIP_MARK)) {
			return { bytes, ...(await openExcel(buffer, format === "xlsx-whole")) };
		}
		if (startsWith(buffer, OLD_EXCEL_MARK)) {
			throw new LoadError("old_excel");
		}
	}
	const text = decodeText(buffer);
	if (text.startsWith(LFS_POINTER)) {
		throw new LoadError("stored_elsewhere");
	}
	if (WEB_PAGE.test(text)) {
		throw new LoadError("web_page");
	}
	// Text has no zeros in it, so this is a picture, a PDF or the like.
	const isBinary = format === undefined && text.includes("\0");
	if (format === "parquet" || isExcel || isBinary) {
		throw new LoadError("unreadable");
	}
	try {
		const tables = readTables(text, format ?? guessFormat(contentType, text));
		return { bytes, unzippedBytes, tables };
	} catch (error) {
		throw new LoadError("unreadable", error instanceof Error ? error.message : "");
	}
}
