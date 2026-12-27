/** Finds the files inside a zip file, and unzips them one at a time. */
import { unzipPart } from "./gunzip.ts";
import { LoadError } from "./load-error.ts";

/** Marks the list of files, which is at the end, and each entry in it. */
const END_MARK = 0x06_05_4b_50;
const ENTRY_MARK = 0x02_01_4b_50;
const END_LENGTH = 22;
const ENTRY_LENGTH = 46;
const LOCAL_LENGTH = 30;
/**
 * Zip files over 4 GB keep their numbers in other places, with the usual ones left full. Some programs
 * do so for small files too.
 */
const BIG_END_MARK = 0x06_06_4b_50;
const BIG_POINTER_MARK = 0x07_06_4b_50;
const BIG_POINTER_LENGTH = 20;
const BIG_NUMBERS = 1;
const FULL = 0xff_ff_ff_ff;
const STORED = 0;
const DEFLATED = 8;
/** What these bits of an entry's flags say about it. */
const IS_LOCKED = 1;
const IS_UTF8 = 0x08_00;
const DAMAGED = "The file is damaged or incomplete.";

/** What bytes from 128 mean in names that aren't in UTF-8, as they come from DOS. */
const DOS_LETTERS =
	"ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00A0";

export interface ZippedFile {
	/** With the folders it is in. */
	name: string;
	/** In bytes, once unzipped. */
	size: number;
}

interface Entry extends ZippedFile {
	start: number;
	length: number;
	method: number;
	isLocked: boolean;
}

export interface Zip {
	files: ReadonlyArray<ZippedFile>;
	has: (name: string) => boolean;
	/** Unzips a file, or returns nothing if there is no such file. */
	unzip: (name: string) => Promise<ArrayBuffer | undefined>;
	/** The same, as text. */
	read: (name: string) => Promise<string | undefined>;
	/** How much has been unzipped so far. */
	unzippedBytes: () => number;
}

function readName(bytes: Uint8Array<ArrayBuffer>, isUtf8: boolean): string {
	let name: string;
	try {
		// Many programs use UTF-8 without saying so.
		name = new TextDecoder("utf-8", { fatal: !isUtf8 }).decode(bytes);
	} catch {
		name = Array.from(bytes, (byte) =>
			byte < 128 ? String.fromCodePoint(byte) : (DOS_LETTERS[byte - 128] ?? ""),
		).join("");
	}
	return name.replaceAll("\\", "/");
}

function readBig(view: DataView, at: number): number {
	return Number(view.getBigUint64(at, true));
}

/** Where the list of files starts, and how many there are. */
function findList(view: DataView): { at: number; count: number } {
	let end = view.byteLength - END_LENGTH;
	while (end >= 0 && view.getUint32(end, true) !== END_MARK) {
		end -= 1;
	}
	if (end < 0) {
		throw new Error(DAMAGED);
	}
	const pointer = end - BIG_POINTER_LENGTH;
	if (pointer >= 0 && view.getUint32(pointer, true) === BIG_POINTER_MARK) {
		const big = readBig(view, pointer + 8);
		if (view.getUint32(big, true) === BIG_END_MARK) {
			return { at: readBig(view, big + 48), count: readBig(view, big + 32) };
		}
	}
	return { at: view.getUint32(end + 16, true), count: view.getUint16(end + 10, true) };
}

/** Fills in the numbers that are kept after an entry, which are only there for those left full. */
function readNumbers(view: DataView, at: number, extra: number, end: number): Array<number> {
	const numbers = [at + 24, at + 20, at + 42].map((place) => view.getUint32(place, true));
	let field = extra;
	while (field + 4 <= end && view.getUint16(field, true) !== BIG_NUMBERS) {
		field += 4 + view.getUint16(field + 2, true);
	}
	let next = field + 4;
	return numbers.map((number) => {
		if (number !== FULL || next + 8 > end) {
			return number;
		}
		next += 8;
		return readBig(view, next - 8);
	});
}

function listEntries(view: DataView<ArrayBuffer>): Array<Entry> {
	const entries: Array<Entry> = [];
	const list = findList(view);
	let { at } = list;
	for (let left = list.count; left > 0; left -= 1) {
		if (view.getUint32(at, true) !== ENTRY_MARK) {
			throw new Error(DAMAGED);
		}
		const flags = view.getUint16(at + 8, true);
		const extra = at + ENTRY_LENGTH + view.getUint16(at + 28, true);
		const end = extra + view.getUint16(at + 30, true);
		const name = new Uint8Array(view.buffer, at + ENTRY_LENGTH, extra - at - ENTRY_LENGTH);
		const [size = 0, length = 0, start = 0] = readNumbers(view, at, extra, end);
		entries.push({
			name: readName(name, (flags & IS_UTF8) !== 0),
			size,
			length,
			start,
			method: view.getUint16(at + 10, true),
			isLocked: (flags & IS_LOCKED) !== 0,
		});
		at = end + view.getUint16(at + 32, true);
	}
	return entries;
}

/** Everything read from it has to fit in maxBytes, once unzipped. */
export function openZip(buffer: ArrayBuffer, maxBytes: number): Zip {
	const view = new DataView(buffer);
	const entries = listEntries(view);
	const byName = new Map(entries.map((entry) => [entry.name, entry]));
	// Excel doesn't mind which case names are in, so neither does this.
	const byLowerName = new Map(entries.map((entry) => [entry.name.toLowerCase(), entry]));
	const find = (name: string): Entry | undefined =>
		byName.get(name) ?? byLowerName.get(name.toLowerCase());
	let used = 0;
	const unzip = async (name: string): Promise<ArrayBuffer | undefined> => {
		const entry = find(name);
		if (!entry) {
			return undefined;
		}
		const { start, length, method, isLocked } = entry;
		if (isLocked) {
			throw new LoadError("locked");
		}
		if (method !== STORED && method !== DEFLATED) {
			throw new Error("It's zipped in a way that browsers can't unzip.");
		}
		const data =
			start + LOCAL_LENGTH + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
		const part = new Uint8Array(buffer, data, length);
		const chunks =
			method === STORED ? [part] : await unzipPart(part, maxBytes - used, "deflate-raw");
		if (!chunks) {
			throw new Error(DAMAGED);
		}
		used += chunks.reduce((total, { byteLength }) => total + byteLength, 0);
		if (used > maxBytes) {
			throw new LoadError("too_large");
		}
		return await new Blob(chunks).arrayBuffer();
	};
	return {
		files: entries.filter(({ name }) => !name.endsWith("/")),
		has: (name) => find(name) !== undefined,
		unzip,
		read: async (name) => {
			const file = await unzip(name);
			return file && new TextDecoder().decode(file);
		},
		unzippedBytes: () => used,
	};
}
