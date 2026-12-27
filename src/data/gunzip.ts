/** Unzips gzipped files, using what browsers have built in. */
import { LoadError } from "./load-error.ts";

type Bytes = Uint8Array<ArrayBuffer>;

/** How each zipped part starts. The third byte is the only method there is. */
const MARK = [0x1f, 0x8b, 0x08] as const;
/** These bits of the fourth byte are always empty. */
const RESERVED_FLAGS = 0xe0;

function isStart(data: Bytes, at: number): boolean {
	const flags = data[at + MARK.length];
	return (
		flags !== undefined &&
		(flags & RESERVED_FLAGS) === 0 &&
		MARK.every((byte, index) => data[at + index] === byte)
	);
}

export function isGzipped(buffer: ArrayBuffer): boolean {
	return isStart(new Uint8Array(buffer), 0);
}

/** Where the next part might start, or the end of the file. */
function nextStart(data: Bytes, from: number): number {
	let at = data.indexOf(MARK[0], from);
	while (at !== -1 && !isStart(data, at)) {
		at = data.indexOf(MARK[0], at + 1);
	}
	return at === -1 ? data.length : at;
}

/** Returns nothing when the part is damaged or cut short. */
export async function unzipPart(
	part: Bytes,
	maxBytes: number,
	method: "gzip" | "deflate-raw" = "gzip",
): Promise<Array<Bytes> | undefined> {
	const reader = new Blob([part]).stream().pipeThrough(new DecompressionStream(method)).getReader();
	const chunks: Array<Bytes> = [];
	let bytes = 0;
	for (;;) {
		let chunk: ReadableStreamReadResult<Bytes>;
		try {
			// Each chunk has to arrive before the next can be asked for.
			chunk = await reader.read();
		} catch {
			return undefined;
		}
		if (chunk.done) {
			return chunks;
		}
		bytes += chunk.value.byteLength;
		if (bytes > maxBytes) {
			await reader.cancel();
			throw new LoadError("too_large");
		}
		chunks.push(chunk.value);
	}
}

/**
 * Some files are several zipped parts joined together, which browsers won't unzip in one go. So each
 * part is unzipped up to where the next seems to start. The same bytes can turn up by chance in the
 * middle of a part, which then looks cut short, so it is tried again up to the start after that.
 */
export async function gunzip(buffer: ArrayBuffer, maxBytes: number): Promise<ArrayBuffer> {
	const data = new Uint8Array(buffer);
	const chunks: Array<Bytes> = [];
	let bytes = 0;
	let start = 0;
	let end = 0;
	while (start < data.length) {
		end = nextStart(data, Math.max(end, start) + 1);
		const part = await unzipPart(data.subarray(start, end), maxBytes - bytes);
		if (part) {
			for (const chunk of part) {
				bytes += chunk.byteLength;
				chunks.push(chunk);
			}
			start = end;
		} else if (end === data.length) {
			throw new LoadError("unreadable", "The file is damaged or incomplete.");
		}
	}
	return await new Blob(chunks).arrayBuffer();
}
