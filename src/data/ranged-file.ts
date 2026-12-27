/** A file that is downloaded in pieces, so that only the parts that are needed are fetched. */
import { codeFor, LoadError } from "./load-error.ts";
import type { FileRequest, FileSource } from "./protocol.ts";

/** Says how much has arrived, and how much there is once that is known. */
export type OnProgress = (bytes: number, total?: number) => void;

export interface ByteRange {
	start: number;
	/** Just past the last byte. */
	end: number;
}

interface Piece extends ByteRange {
	data: Uint8Array<ArrayBuffer>;
}

const REQUESTS_AT_ONCE = 6;

export function toSize(text: string | null): number | undefined {
	const size = Number(text);
	return size > 0 ? size : undefined;
}

/**
 * Asks how big a file is. Most sites compress what they send and only give the smaller size, but
 * browsers ask for part of a file uncompressed, so asking for a part that is all of it gives the
 * full size. HEAD means none of it is sent.
 */
export async function measure({ url, headers }: FileRequest): Promise<number | undefined> {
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

function holds(piece: Piece, { start, end }: ByteRange): boolean {
	return piece.start <= start && piece.end >= end;
}

async function fetchPiece(
	{ url, headers }: FileRequest,
	{ start, end }: ByteRange,
	onArrival: (bytes: number) => void,
): Promise<Piece> {
	let response: Response;
	try {
		response = await fetch(url, {
			// Written this way, sites don't have to agree to it in advance.
			headers: { ...headers, Range: `bytes=${String(start)}-${String(end - 1)}` },
			credentials: "omit",
			referrerPolicy: "no-referrer",
		});
	} catch {
		throw new LoadError("blocked");
	}
	if (response.status !== 206 || !response.body) {
		await response.body?.cancel();
		throw new LoadError(codeFor(response.status, headers !== undefined));
	}
	const data = new Uint8Array(end - start);
	const reader = response.body.getReader();
	let at = 0;
	for (;;) {
		// Each chunk has to arrive before the next can be asked for.
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		if (at + value.byteLength > data.byteLength) {
			await reader.cancel();
			throw new LoadError("refused");
		}
		data.set(value, at);
		at += value.byteLength;
		onArrival(value.byteLength);
	}
	if (at !== data.byteLength) {
		throw new LoadError("refused");
	}
	return { start, end, data };
}

/** Reads part of a file on the visitor's own computer. */
async function readPiece(file: File, { start, end }: ByteRange): Promise<Piece> {
	try {
		return { start, end, data: new Uint8Array(await file.slice(start, end).arrayBuffer()) };
	} catch {
		throw new LoadError("gone");
	}
}

/** Works as an AsyncBuffer, which is what hyparquet reads from. */
export class RangedFile {
	readonly byteLength: number;
	/** How much has been downloaded so far. */
	bytes = 0;
	private readonly source: FileRequest | File | undefined;
	private readonly pieces: Array<Piece> = [];
	private total: number | undefined;
	private readonly onProgress: OnProgress | undefined;

	constructor(byteLength: number, source?: FileRequest | File, onProgress?: OnProgress) {
		this.byteLength = byteLength;
		this.source = source;
		this.onProgress = onProgress;
	}

	/** Wraps a file that has been downloaded already. */
	static from(data: Uint8Array<ArrayBuffer>): RangedFile {
		const file = new RangedFile(data.byteLength);
		file.bytes = data.byteLength;
		file.pieces.push({ start: 0, end: data.byteLength, data });
		return file;
	}

	async slice(start: number, end = this.byteLength): Promise<ArrayBuffer> {
		const found =
			this.pieces.find((piece) => holds(piece, { start, end })) ??
			(await this.fetch({ start, end }));
		return found.data.slice(start - found.start, end - found.start).buffer;
	}

	/** Downloads parts of the file that will be needed, and keeps them. */
	async load(ranges: Array<ByteRange>): Promise<void> {
		const missing = ranges.filter((range) => !this.pieces.some((piece) => holds(piece, range)));
		let size = 0;
		for (const { start, end } of missing) {
			size += end - start;
		}
		this.total = this.bytes + size;
		const queue = missing.values();
		const work = async (): Promise<void> => {
			for (const range of queue) {
				this.pieces.push(await this.fetch(range));
			}
		};
		await Promise.all(Array.from({ length: REQUESTS_AT_ONCE }, work));
		this.total = undefined;
	}

	private async fetch(range: ByteRange): Promise<Piece> {
		if (!this.source) {
			throw new LoadError("unreadable", "The file ends too soon.");
		}
		const onArrival = (bytes: number): void => {
			this.bytes += bytes;
			this.onProgress?.(this.bytes, this.total);
		};
		if (this.source instanceof File) {
			const piece = await readPiece(this.source, range);
			onArrival(piece.data.byteLength);
			return piece;
		}
		return await fetchPiece(this.source, range, onArrival);
	}
}

/**
 * Opens a file whose last bytes are the ones given. Returns nothing when the site can't send part
 * of a file, or when that isn't how it ends.
 */
export async function openRanged(
	files: FileSource,
	ending: string,
	tail: number,
	onProgress?: OnProgress,
): Promise<RangedFile | undefined> {
	for (const source of files instanceof File ? [files] : files) {
		const size = source instanceof File ? source.size : await measure(source);
		if (size !== undefined) {
			const file = new RangedFile(size, source, onProgress);
			try {
				await file.load([{ start: Math.max(0, size - tail), end: size }]);
				const last = await file.slice(Math.max(0, size - ending.length));
				return new TextDecoder().decode(last) === ending ? file : undefined;
			} catch {
				return undefined;
			}
		}
	}
	return undefined;
}
