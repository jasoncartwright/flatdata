/** Finds the files inside a zip file, and unzips them one at a time. */
import { unzipPart } from "./gunzip.ts";
import { LoadError } from "./load-error.ts";

/** Marks the list of files, which is at the end, and each entry in it. */
const END_MARK = 0x06_05_4b_50;
const ENTRY_MARK = 0x02_01_4b_50;
const END_LENGTH = 22;
const ENTRY_LENGTH = 46;
const LOCAL_LENGTH = 30;
const STORED = 0;
const DEFLATED = 8;

interface Entry {
	start: number;
	length: number;
	method: number;
}

export interface Zip {
	/** Unzips a file and returns its text, or nothing if there is no such file. */
	read: (name: string) => Promise<string | undefined>;
	/** How much has been unzipped so far. */
	unzippedBytes: () => number;
}

function listEntries(view: DataView<ArrayBuffer>): Map<string, Entry> {
	let end = view.byteLength - END_LENGTH;
	while (end >= 0 && view.getUint32(end, true) !== END_MARK) {
		end -= 1;
	}
	const entries = new Map<string, Entry>();
	if (end < 0) {
		return entries;
	}
	let at = view.getUint32(end + 16, true);
	for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
		if (view.getUint32(at, true) !== ENTRY_MARK) {
			break;
		}
		const nameLength = view.getUint16(at + 28, true);
		const name = new TextDecoder().decode(
			new Uint8Array(view.buffer, at + ENTRY_LENGTH, nameLength),
		);
		// Excel doesn't mind which case names are in, so neither does this.
		entries.set(name.toLowerCase(), {
			method: view.getUint16(at + 10, true),
			length: view.getUint32(at + 20, true),
			start: view.getUint32(at + 42, true),
		});
		at += ENTRY_LENGTH + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
	}
	return entries;
}

/** Everything read from it has to fit in maxBytes, once unzipped. */
export function openZip(buffer: ArrayBuffer, maxBytes: number): Zip {
	const view = new DataView(buffer);
	const entries = listEntries(view);
	let used = 0;
	const read = async (name: string): Promise<string | undefined> => {
		const entry = entries.get(name.toLowerCase());
		if (!entry) {
			return undefined;
		}
		const { start, length, method } = entry;
		const data =
			start + LOCAL_LENGTH + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
		const part = new Uint8Array(buffer, data, length);
		let chunks: Array<Uint8Array<ArrayBuffer>> | undefined;
		if (method === STORED) {
			chunks = [part];
		} else if (method === DEFLATED) {
			chunks = await unzipPart(part, maxBytes - used, "deflate-raw");
		}
		if (!chunks) {
			throw new Error("The file is damaged or incomplete.");
		}
		used += chunks.reduce((total, { byteLength }) => total + byteLength, 0);
		if (used > maxBytes) {
			throw new LoadError("too_large");
		}
		return await new Blob(chunks).text();
	};
	return { read, unzippedBytes: () => used };
}
