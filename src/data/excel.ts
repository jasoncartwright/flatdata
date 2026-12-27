/** Reads the sheets of an Excel file, which is a zip file of XML. */
import { MAX_COLUMNS, MAX_ROWS, NOT_A_SPREADSHEET, roundOff, writeDuration } from "./sheet.ts";
import type { Merge, Sheet } from "./sheet.ts";
import type { Cell } from "./tables.ts";
import { decode, findTags } from "./xml.ts";
import type { Zip } from "./zip.ts";

type StyleKind = "date" | "duration" | undefined;

const LETTERS = 26;
const DAY_SECONDS = 86_400;
/** 1 January 1970, counting days as Excel does. */
const EPOCH = 25_569;
/** How many days later counting starts in files from old versions of Excel for Mac. */
const MAC_OFFSET = 1462;
/** Excel believes there was a 29 February 1900, which was day 60. */
const FALSE_LEAP_DAY = 60;
/** 31 December 9999. */
const MAX_DAY = 2_958_465;

/** Excel writes characters that XML can't hold in this way. */
const ESCAPED = /_x(?<hex>[\dA-F]{4})_/giu;
const PHONETIC = /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/gu;
const TEXT = /<(?:\w+:)?t(?:\s[^>]*)?>(?<text>[^<]*)</gu;
const STRING = /<(?:\w+:)?si(?:\s[^>]*)?(?:\/>|>(?<inner>[\s\S]*?)<\/(?:\w+:)?si>)/gu;
const ROW_OR_CELL =
	/<(?:\w+:)?row(?<row>\s[^>]*)?>|<(?:\w+:)?c(?<cell>\s[^>]*?)?(?:\/>|>(?<inner>[\s\S]*?)<\/(?:\w+:)?c>)/gu;
const VALUE = /<(?:\w+:)?v(?:\s[^>]*)?>(?<value>[^<]*)</u;
/** The few attributes that every cell needs, which are quicker to find one at a time. */
const PLACE = /\sr\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/u;
const TYPE = /\st\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/u;
const STYLE = /\ss\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/u;
const REFERENCE = /^(?<letters>[A-Z]+)(?<number>\d+)$/u;

function decodeValue(text: string): string {
	const plain = decode(text);
	return plain.includes("_x")
		? plain.replaceAll(ESCAPED, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
		: plain;
}

/** Leaves out the pronunciations that Japanese text can come with. */
function textIn(xml: string): string {
	const spoken = xml.includes("rPh") ? xml.replaceAll(PHONETIC, "") : xml;
	return [...spoken.matchAll(TEXT)].map(({ groups }) => decodeValue(groups?.text ?? "")).join("");
}

function kindOfFormat(code: string): StyleKind {
	const [first = ""] = code.split(";", 1);
	const bare = first.replaceAll(/"[^"]*"|\\.|[_*]./gu, "");
	if (/\[(?:h+|m+|s+)\]/iu.test(bare)) {
		return "duration";
	}
	return /[ymdhs]/iu.test(bare.replaceAll(/\[[^\]]*\]|general/giu, "")) ? "date" : undefined;
}

/** The formats that Excel has built in, which files refer to by number alone. */
function kindOfBuiltIn(id: number): StyleKind {
	if (id === 46) {
		return "duration";
	}
	const isDate =
		(id >= 14 && id <= 22) ||
		id === 45 ||
		id === 47 ||
		(id >= 27 && id <= 36) ||
		(id >= 50 && id <= 58);
	return isDate ? "date" : undefined;
}

/** What each style in the file says its numbers are. */
function readStyles(xml: string): Array<StyleKind> {
	const codes = new Map(
		findTags(xml, "numFmt").map((tag): [string, string] => [
			tag.get("numFmtId") ?? "",
			tag.get("formatCode") ?? "",
		]),
	);
	const used = /<(?:\w+:)?cellXfs\b[\s\S]*?<\/(?:\w+:)?cellXfs>/u.exec(xml)?.[0] ?? "";
	return findTags(used, "xf").map((tag) => {
		const id = tag.get("numFmtId") ?? "";
		const code = codes.get(id);
		return code === undefined ? kindOfBuiltIn(Number(id)) : kindOfFormat(code);
	});
}

function toDuration(days: number): string {
	return writeDuration(Math.round(days * DAY_SECONDS));
}

/** Dates are kept as numbers of days, and times as parts of one. */
function toDate(days: number, isMac: boolean): string {
	if (days < 1) {
		return toDuration(days);
	}
	let real = days;
	if (isMac) {
		real += MAC_OFFSET;
	} else if (days < FALSE_LEAP_DAY) {
		real += 1;
	}
	const iso = new Date(Math.round((real - EPOCH) * DAY_SECONDS) * 1000).toISOString();
	return Number.isInteger(days) ? iso.slice(0, 10) : iso.slice(0, 19).replace("T", " ");
}

function toNumberCell(raw: string, kind: StyleKind, isMac: boolean): Cell {
	const value = Number(raw);
	if (Number.isNaN(value)) {
		return raw;
	}
	if (kind !== undefined && value >= 0 && value <= MAX_DAY) {
		return kind === "date" ? toDate(value, isMac) : toDuration(value);
	}
	return roundOff(value);
}

function readAttribute(tag: string, pattern: RegExp): string | undefined {
	const { double, single } = pattern.exec(tag)?.groups ?? {};
	return double ?? single;
}

function readPosition(reference: string): [row: number, column: number] | undefined {
	const { letters, number } = REFERENCE.exec(reference)?.groups ?? {};
	if (letters === undefined) {
		return undefined;
	}
	let column = 0;
	for (const letter of letters) {
		column = column * LETTERS + (letter.codePointAt(0) ?? 0) - 64;
	}
	return [Number(number) - 1, column - 1];
}

function readMerges(xml: string): Array<Merge> {
	return findTags(xml, "mergeCell").flatMap((tag) => {
		const [from = "", to = from] = (tag.get("ref") ?? "").split(":");
		const start = readPosition(from);
		const end = readPosition(to);
		return start && end ? [{ top: start[0], left: start[1], bottom: end[0], right: end[1] }] : [];
	});
}

interface Shared {
	strings: Array<string>;
	styles: Array<StyleKind>;
	isMac: boolean;
}

function readCell(tag: string, inner: string, shared: Shared): Cell {
	const type = readAttribute(tag, TYPE) ?? "n";
	if (type === "inlineStr") {
		return textIn(inner);
	}
	const raw = VALUE.exec(inner)?.groups?.value;
	if (raw === undefined || raw === "") {
		return null;
	}
	if (type === "s") {
		return shared.strings[Number(raw)] ?? null;
	}
	if (type === "b") {
		return raw === "1" || raw === "true";
	}
	return type === "n"
		? toNumberCell(raw, shared.styles[Number(readAttribute(tag, STYLE) ?? 0)], shared.isMac)
		: decodeValue(raw);
}

function readRows(xml: string, shared: Shared): Array<Array<Cell>> {
	const rows: Array<Array<Cell>> = [];
	let row = -1;
	let column = -1;
	for (const { 0: found, groups = {} } of xml.matchAll(ROW_OR_CELL)) {
		const tag = groups.cell ?? groups.row ?? "";
		const place = readAttribute(tag, PLACE);
		if (/^<(?:\w+:)?row/u.test(found)) {
			row = place === undefined ? row + 1 : Number(place) - 1;
			column = -1;
			continue;
		}
		// Cells only say where they are if the program that wrote the file chose to.
		[row, column] = readPosition(place ?? "") ?? [row, column + 1];
		const cell = groups.inner === undefined ? null : readCell(tag, groups.inner, shared);
		const isBlank = cell === null || (typeof cell === "string" && cell.trim() === "");
		if (isBlank || row < 0 || row >= MAX_ROWS || column >= MAX_COLUMNS) {
			continue;
		}
		while (rows.length <= row) {
			rows.push([]);
		}
		const cells = rows[row] ?? [];
		while (cells.length < column) {
			cells.push(null);
		}
		cells[column] = cell;
	}
	return rows;
}

/** Where a part of the file says its other parts are, by ID and by kind. */
async function readLinks(
	read: (name: string) => Promise<string | undefined>,
	path: string,
): Promise<{ byId: Map<string, string>; byKind: Map<string, string> }> {
	const at = path.lastIndexOf("/") + 1;
	const folder = path.slice(0, at);
	const byId = new Map<string, string>();
	const byKind = new Map<string, string>();
	const xml = (await read(`${folder}_rels/${path.slice(at)}.rels`)) ?? "";
	for (const tag of findTags(xml, "Relationship")) {
		const target = new URL(tag.get("Target") ?? "", `https://x/${folder}`).pathname.slice(1);
		byId.set(tag.get("Id") ?? "", target);
		byKind.set(tag.get("Type")?.split("/").at(-1) ?? "", target);
	}
	return { byId, byKind };
}

export async function readExcel({ read }: Zip): Promise<Array<Sheet>> {
	const start = await readLinks(read, "");
	const path = start.byKind.get("officeDocument") ?? "xl/workbook.xml";
	const book = (await read(path)) ?? "";
	const listed = findTags(book, "sheet");
	if (listed.length === 0) {
		throw new Error(NOT_A_SPREADSHEET);
	}
	const { byId, byKind } = await readLinks(read, path);
	const strings = (await read(byKind.get("sharedStrings") ?? "")) ?? "";
	const [properties] = findTags(book, "workbookPr");
	const shared: Shared = {
		strings: [...strings.matchAll(STRING)].map(({ groups }) => textIn(groups?.inner ?? "")),
		styles: readStyles((await read(byKind.get("styles") ?? "")) ?? ""),
		isMac: /^(?:1|true)$/u.test(properties?.get("date1904") ?? ""),
	};
	const sheets: Array<Sheet> = [];
	for (const tag of listed) {
		const id = [...tag].find(([name]) => name.endsWith(":id"))?.[1] ?? "";
		const isHidden = /hidden/iu.test(tag.get("state") ?? "");
		// One at a time, so that only one sheet's XML is in memory.
		const xml = isHidden ? undefined : await read(byId.get(id) ?? "");
		const rows = xml === undefined ? [] : readRows(xml, shared);
		// Charts have sheets of their own, with no rows.
		if (xml !== undefined && rows.length > 0) {
			sheets.push({ name: tag.get("name") ?? "", rows, merges: readMerges(xml) });
		}
	}
	return sheets;
}
