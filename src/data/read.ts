/** Downloads a data file and turns it into tables. Runs in the background threads. */
import { dataFilesIn, formatOf, guessFormat } from "./format.ts";
import type { TextFormat } from "./format.ts";
import { gunzip, isGzipped } from "./gunzip.ts";
import { ChoiceError, codeFor, LoadError } from "./load-error.ts";
import type { FileRequest, FileSource, LoadErrorCode, Reading, ZipContents } from "./protocol.ts";
import { measure, openRanged, RangedFile, toSize } from "./ranged-file.ts";
import type { OnProgress } from "./ranged-file.ts";
import { readTables } from "./tables.ts";
import type { Table } from "./tables.ts";
import { openZip } from "./zip.ts";
import type { Zip } from "./zip.ts";

const MAX_BYTES = 100 * 1024 * 1024;
const MEASURE_AFTER_MS = 300;
const WEB_PAGE = /^\s*<(?:!doctype html|html)\b/iu;
/** How Parquet files start and end. */
const PARQUET_MARK = "PAR1";
/** As much of the end of a file as hyparquet starts by asking for. */
const PARQUET_TAIL = 512 * 1024;
/** How zip files start, which spreadsheets are too, and how older or locked Excel ones do. */
const ZIP_MARK = "PK\u0003\u0004";
const OLD_EXCEL_MARK = "\u00D0\u00CF\u0011\u00E0";
/** Files that are only in the zip files that spreadsheets and other documents are. */
const DOCUMENT_MARKS = ["_rels/.rels", "xl/workbook.xml", "META-INF/manifest.xml"];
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
	/** Set when it came out of a zip file. */
	zip?: ZipContents;
}

/** What is known about a file once it has arrived. */
type Opened = Omit<Contents, "bytes">;

function unreadable(error: unknown): LoadError {
	return error instanceof LoadError
		? error
		: new LoadError("unreadable", error instanceof Error ? error.message : "");
}

async function openParquet(file: RangedFile, needsAll: boolean): Promise<Contents> {
	const { readParquet } = await import("./parquet.ts");
	try {
		const table = await readParquet(file, needsAll);
		return { bytes: file.bytes, unzippedBytes: file.bytes, tables: [table] };
	} catch (error) {
		throw unreadable(error);
	}
}

async function openSpreadsheet(zip: Zip, isWhole: boolean): Promise<Opened> {
	const { readSpreadsheet } = await import("./spreadsheet.ts");
	const tables = await readSpreadsheet(zip, isWhole);
	return { unzippedBytes: zip.unzippedBytes(), tables };
}

/** Opens the file that was asked for, or the only one there is. */
async function openInside(
	zip: Zip,
	buffer: ArrayBuffer,
	{ zipFile, isWholeSheet }: Reading,
	needsAll: boolean,
): Promise<Opened> {
	const files = dataFilesIn(zip.files);
	const name = zipFile ?? (files.length === 1 ? files[0]?.name : undefined);
	if (files.length === 0 && name === undefined) {
		throw new LoadError("nothing_in_zip");
	}
	const inside = zip.files.some((file) => file.name === name)
		? await zip.unzip(name ?? "")
		: undefined;
	if (name === undefined || !inside) {
		throw new ChoiceError({ files, buffer });
	}
	const reading = { format: formatOf(name), isWholeSheet };
	return { ...(await open(inside, "", reading, needsAll)), zip: { files, name, buffer } };
}

async function openZipped(
	buffer: ArrayBuffer,
	reading: Reading,
	needsAll: boolean,
): Promise<Opened> {
	try {
		const zip = openZip(buffer, MAX_BYTES);
		return reading.format === "spreadsheet" || DOCUMENT_MARKS.some(zip.has)
			? await openSpreadsheet(zip, reading.isWholeSheet ?? false)
			: await openInside(zip, buffer, reading, needsAll);
	} catch (error) {
		throw unreadable(error);
	}
}

/** Opens a KMZ file, which is a KML file zipped up with its pictures. */
async function openKmz(buffer: ArrayBuffer, needsAll: boolean): Promise<Opened> {
	try {
		const zip = openZip(buffer, MAX_BYTES);
		const files = zip.files.filter(({ name }) => /\.kml$/iu.test(name));
		// Any in folders are extra parts of the main one.
		const main = files.find(({ name }) => !name.includes("/")) ?? files[0];
		const inside = main && (await zip.unzip(main.name));
		if (!inside) {
			throw new LoadError("no_places");
		}
		return await open(inside, "", { format: "places" }, needsAll);
	} catch (error) {
		throw unreadable(error);
	}
}

async function readText(
	text: string,
	format: TextFormat | "places",
	isWhole = false,
): Promise<Array<Table>> {
	if (format !== "places") {
		return readTables(text, format, isWhole);
	}
	const { readPlaceFile } = await import("./place-file.ts");
	return readPlaceFile(text);
}

function startsWith(buffer: ArrayBuffer, mark: string): boolean {
	const start = new Uint8Array(buffer, 0, Math.min(mark.length, buffer.byteLength));
	return String.fromCodePoint(...start) === mark;
}

/** Works out what has arrived, and reads it. */
async function open(
	sent: ArrayBuffer,
	contentType: string,
	reading: Reading,
	needsAll: boolean,
): Promise<Opened> {
	const { format } = reading;
	// Some sites have the browser unzip it on the way, so go by what arrived and not by its name.
	const buffer = isGzipped(sent) ? await gunzip(sent, MAX_BYTES) : sent;
	if ((format === undefined || format === "parquet") && startsWith(buffer, PARQUET_MARK)) {
		return await openParquet(RangedFile.from(new Uint8Array(buffer)), needsAll);
	}
	if (format === "places" && startsWith(buffer, ZIP_MARK)) {
		return await openKmz(buffer, needsAll);
	}
	if (format === undefined || format === "spreadsheet" || format === "zip") {
		if (startsWith(buffer, ZIP_MARK)) {
			return await openZipped(buffer, reading, needsAll);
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
	if (format === "parquet" || format === "spreadsheet" || format === "zip" || isBinary) {
		throw new LoadError("unreadable");
	}
	try {
		const tables = await readText(
			text,
			format ?? guessFormat(contentType, text),
			reading.isWholeSheet,
		);
		return { unzippedBytes: buffer.byteLength, tables };
	} catch (error) {
		throw unreadable(error);
	}
}

/** Big Parquet files are read in part, unless all of it is needed. */
export async function readFile(
	files: FileSource,
	reading: Reading = {},
	onProgress?: OnProgress,
	needsAll = false,
): Promise<Contents> {
	if (reading.format === "parquet") {
		const file = await openRanged(files, PARQUET_MARK, PARQUET_TAIL, onProgress);
		if (file) {
			return await openParquet(file, needsAll);
		}
	}
	const { bytes, buffer, contentType } = await (files instanceof File
		? readLocal(files, onProgress)
		: download(files, onProgress));
	return { ...(await open(buffer, contentType, reading, needsAll)), bytes };
}
