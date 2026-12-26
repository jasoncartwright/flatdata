/**
 * Reads the YAML that data files use: block and flow collections, every kind of string, comments,
 * anchors, aliases and merge keys. It doesn't support keys that are themselves collections.
 */
import type { Json } from "./tables.ts";

const INTEGER = /^[+-]?\d+$/u;
const PREFIXED = /^0(?:x[\da-f]+|o[0-7]+)$/iu;
const FLOAT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/iu;
const NULLS = new Set(["", "~", "null", "Null", "NULL"]);
const TRUES = new Set(["true", "True", "TRUE"]);
const FALSES = new Set(["false", "False", "FALSE"]);
const ESCAPES = new Map([
	["0", "\0"],
	["a", "\u0007"],
	["b", "\b"],
	["t", "\t"],
	["n", "\n"],
	["v", "\v"],
	["f", "\f"],
	["r", "\r"],
	["e", "\u001B"],
	["N", "\u0085"],
	["_", "\u00A0"],
	["L", "\u2028"],
	["P", "\u2029"],
]);
const CODE_LENGTHS = new Map([
	["x", 2],
	["u", 4],
	["U", 8],
]);

/** A plain key and its colon, or nothing when the line isn't a mapping entry. */
const PLAIN_KEY = /(?:[^\s#:]|:(?=\S)|(?<=\S)#|[ \t]+(?=[^\s#:]|:\S))+(?=[ \t]*:(?:[ \t\n]|$))/uy;
const DOUBLE_QUOTED = /"(?:[^"\\]|\\[\s\S])*"/uy;
const SINGLE_QUOTED = /'(?:[^']|'')*'/uy;
const KEY_END = /[ \t]*:(?=[ \t\n]|$)/uy;
const DASH = /-(?=[ \t\n]|$)/uy;
const DOCUMENT_MARK = /(?:---|\.\.\.)(?=[ \t\n]|$)/uy;
const BLANKS = /(?:[ \t]*(?:#[^\n]*)?(?:\n|$))*[ \t]*/uy;
const SPACES = /[ \t]*/uy;
const LINE_END = /[ \t]*(?:#[^\n]*)?(?:\n|$)/uy;
const PLAIN_LINE = /(?:[^\s#]|(?<=\S)#|[ \t]+(?=[^\s#]))+/uy;
const FLOW_PLAIN =
	/(?:[^\s#:,[\]{}]|:(?=[^\s,[\]{}])|(?<=\S)#|[ \t]+(?=[^\s#:,[\]{}]|:[^\s,[\]{}]))+/uy;
const NAME = /[&*](?<name>[^\s,[\]{}]+)/uy;
const TAG = /!\S*/uy;
const BLOCK_HEADER = /(?<style>[|>])(?<options>[+\-\d]*)[ \t]*(?:#[^\n]*)?(?:\n|$)/uy;

/** Joins the lines of a wrapped string: one line break is a space, and more are kept. */
function fold(text: string): string {
	return text
		.replaceAll(/[ \t]*\n[ \t]*/gu, "\n")
		.replaceAll(/\n+/gu, (breaks) => (breaks.length === 1 ? " " : breaks.slice(1)));
}

function unescapeDouble(text: string): string {
	const folded = text.replaceAll(/\\\n[ \t]*/gu, "").includes("\n")
		? fold(text.replaceAll(/\\\n[ \t]*/gu, ""))
		: text.replaceAll(/\\\n[ \t]*/gu, "");
	return folded.replaceAll(/\\(?:x[\da-f]{2}|u[\da-f]{4}|U[\da-f]{8}|[\s\S])/giu, (whole) => {
		const kind = whole.charAt(1);
		if (CODE_LENGTHS.has(kind) && whole.length > 2) {
			return String.fromCodePoint(Number.parseInt(whole.slice(2), 16));
		}
		return ESCAPES.get(kind) ?? kind;
	});
}

function toScalar(text: string): Json {
	if (NULLS.has(text)) {
		return null;
	}
	if (TRUES.has(text)) {
		return true;
	}
	if (FALSES.has(text)) {
		return false;
	}
	if (INTEGER.test(text)) {
		const value = Number(text);
		// Codes such as 007 and very long numbers would lose digits.
		return Number.isSafeInteger(value) && !/^[+-]?0\d/u.test(text) ? value : text;
	}
	if (PREFIXED.test(text)) {
		return Number(text.toLowerCase());
	}
	return FLOAT.test(text) ? Number(text) : text;
}

class YamlReader {
	private at = 0;
	private readonly text: string;
	private anchors = new Map<string, Json>();

	constructor(text: string) {
		this.text = text;
	}

	documents(): Array<Json> {
		const found: Array<Json> = [];
		while (this.at < this.text.length) {
			this.take(BLANKS);
			// Settings for the parser, such as %YAML 1.2, come before the first document.
			while (this.column() === 0 && this.text[this.at] === "%") {
				this.at = this.nextLine();
				this.take(BLANKS);
			}
			const isMarked = this.column() === 0 && this.take(DOCUMENT_MARK) !== undefined;
			if (this.at >= this.text.length && !isMarked) {
				break;
			}
			this.anchors = new Map();
			const start = this.at;
			const value = this.value(-1, true, false);
			this.take(BLANKS);
			if (!this.isDocumentEnd()) {
				this.fail(this.at === start ? "Unexpected text" : "Unexpected text after a value");
			}
			if (value !== null || !isMarked) {
				found.push(value);
			}
		}
		return found;
	}

	private take(pattern: RegExp): string | undefined {
		pattern.lastIndex = this.at;
		const found = pattern.exec(this.text)?.[0];
		if (found !== undefined) {
			this.at += found.length;
		}
		return found;
	}

	private sees(pattern: RegExp): boolean {
		pattern.lastIndex = this.at;
		return pattern.test(this.text);
	}

	private column(): number {
		return this.at - (this.text.lastIndexOf("\n", this.at - 1) + 1);
	}

	private nextLine(from = this.at): number {
		const end = this.text.indexOf("\n", from);
		return end === -1 ? this.text.length : end + 1;
	}

	private isDocumentEnd(): boolean {
		return this.at >= this.text.length || (this.column() === 0 && this.sees(DOCUMENT_MARK));
	}

	private fail(problem: string): never {
		const line = this.text.slice(0, this.at).split("\n").length;
		throw new Error(`${problem} on line ${String(line)}`);
	}

	/**
	 * Reads whatever comes next that belongs to a parent at the given indent. On its own line, or
	 * after a dash, it can be a collection. After "key:" it can't.
	 */
	private value(indent: number, canNest: boolean, canShareIndent: boolean): Json {
		this.take(SPACES);
		let anchor: string | undefined;
		let isText = false;
		for (;;) {
			if (this.text[this.at] === "&") {
				anchor = this.take(NAME)?.slice(1);
			} else if (this.text[this.at] === "!") {
				isText = this.take(TAG) === "!!str" || isText;
			} else {
				break;
			}
			this.take(SPACES);
		}

		let result: Json = null;
		if (this.sees(LINE_END)) {
			this.take(BLANKS);
			const column = this.column();
			const isDeeper = column > indent || (canShareIndent && column === indent && this.sees(DASH));
			if (isDeeper && !this.isDocumentEnd()) {
				result = this.content(indent, true, isText);
			} else if (isText) {
				result = "";
			}
		} else {
			result = this.content(indent, canNest, isText);
		}
		if (anchor !== undefined) {
			this.anchors.set(anchor, result);
		}
		return result;
	}

	private content(indent: number, canNest: boolean, isText: boolean): Json {
		if (canNest && this.sees(DASH)) {
			return this.sequence(this.column());
		}
		const first = this.text[this.at] ?? "";
		if (first === "&" || first === "!") {
			return this.value(indent, canNest, false);
		}
		if (first === "|" || first === ">") {
			return this.blockText(indent);
		}
		if (canNest && this.isKey()) {
			return this.mapping(this.column());
		}
		if (first === "*") {
			return this.alias();
		}
		if (first === "[" || first === "{") {
			return this.flow();
		}
		if (first === '"' || first === "'") {
			return this.quoted();
		}
		const text = this.plain(indent);
		return isText ? text : toScalar(text);
	}

	private isKey(): boolean {
		const start = this.at;
		const first = this.text[start];
		const quote = first === '"' ? DOUBLE_QUOTED : SINGLE_QUOTED;
		const isFound =
			first === '"' || first === "'"
				? this.take(quote) !== undefined && this.sees(KEY_END)
				: this.sees(PLAIN_KEY);
		this.at = start;
		return isFound;
	}

	private sequence(column: number): Array<Json> {
		const items: Array<Json> = [];
		do {
			this.at += 1;
			items.push(this.value(column, true, false));
			this.take(BLANKS);
		} while (!this.isDocumentEnd() && this.column() === column && this.sees(DASH));
		if (!this.isDocumentEnd() && this.column() > column) {
			this.fail("Unexpected indent");
		}
		return items;
	}

	private mapping(column: number): Json {
		const fields = new Map<string, Json>();
		const merged: Array<Json> = [];
		do {
			const first = this.text[this.at];
			const key = first === '"' || first === "'" ? this.quoted() : (this.take(PLAIN_KEY) ?? "");
			this.take(KEY_END);
			const value = this.value(column, false, true);
			if (key === "<<") {
				merged.push(...(Array.isArray(value) ? value : [value]));
			} else {
				fields.set(key, value);
			}
			this.take(BLANKS);
		} while (!this.isDocumentEnd() && this.column() === column && this.isKey());
		if (!this.isDocumentEnd() && this.column() > column) {
			this.fail("Unexpected indent");
		}
		return this.merge(fields, merged);
	}

	/** Fields a mapping sets itself win over the ones it merges in. */
	private merge(fields: Map<string, Json>, merged: Array<Json>): Json {
		for (const source of merged) {
			if (typeof source === "object" && source !== null && !Array.isArray(source)) {
				for (const [key, value] of Object.entries(source)) {
					if (!fields.has(key)) {
						fields.set(key, value);
					}
				}
			}
		}
		return Object.fromEntries(fields);
	}

	private alias(): Json {
		const name = this.take(NAME)?.slice(1) ?? "";
		const value = this.anchors.get(name);
		return value === undefined ? this.fail(`Nothing is called ${name}`) : value;
	}

	private quoted(): string {
		if (this.text[this.at] === '"') {
			const whole = this.take(DOUBLE_QUOTED) ?? this.fail("A quote isn't closed");
			const inside = whole.slice(1, -1);
			return /[\\\n]/u.test(inside) ? unescapeDouble(inside) : inside;
		}
		const whole = this.take(SINGLE_QUOTED) ?? this.fail("A quote isn't closed");
		const inside = whole.slice(1, -1).replaceAll("''", "'");
		return inside.includes("\n") ? fold(inside) : inside;
	}

	/** Text without quotes, which carries on over any lines indented further than its parent. */
	private plain(indent: number): string {
		let text = this.take(PLAIN_LINE) ?? this.fail("Unexpected character");
		for (;;) {
			const end = this.at;
			this.take(SPACES);
			if (this.text[this.at] !== "\n") {
				return text;
			}
			let breaks = 0;
			while (this.text[this.at] === "\n") {
				this.at += 1;
				breaks += 1;
				this.take(SPACES);
			}
			const isMore = !this.isDocumentEnd() && this.column() > indent && this.text[this.at] !== "#";
			if (isMore && this.isKey()) {
				this.fail("Unexpected indent");
			}
			const line = isMore ? this.take(PLAIN_LINE) : undefined;
			if (line === undefined) {
				this.at = end;
				return text;
			}
			text += (breaks === 1 ? " " : "\n".repeat(breaks - 1)) + line;
		}
	}

	private blockText(parent: number): string {
		const header = this.take(BLOCK_HEADER) ?? this.fail("Unexpected character");
		const isFolded = header.startsWith(">");
		const chomp = /[+-]/u.exec(header)?.[0];
		const given = /^.[+-]?(?<digit>[1-9])/u.exec(header)?.groups?.digit;
		let indent = given === undefined ? undefined : Math.max(parent, 0) + Number(given);
		const lines: Array<string> = [];
		while (this.at < this.text.length) {
			const end = this.nextLine();
			const line = this.text.slice(this.at, this.text[end - 1] === "\n" ? end - 1 : end);
			const depth = line.search(/[^ ]/u);
			if (depth !== -1) {
				indent ??= depth;
				if (depth < indent || depth <= parent) {
					break;
				}
			}
			lines.push(depth === -1 && line.length <= (indent ?? Infinity) ? "" : line.slice(indent));
			this.at = end;
		}

		let trailing = 0;
		while (lines.at(-1) === "") {
			lines.pop();
			trailing += 1;
		}
		const body = isFolded ? this.foldLines(lines) : lines.join("\n");
		if (chomp === "-") {
			return body;
		}
		return chomp === "+" ? body + "\n".repeat(trailing + 1) : body && `${body}\n`;
	}

	/** Like fold, but lines that are indented further keep their line breaks. */
	private foldLines(lines: Array<string>): string {
		let text = "";
		let blanks = 0;
		let wasIndented = true;
		for (const [index, line] of lines.entries()) {
			if (line === "") {
				blanks += 1;
				continue;
			}
			const isIndented = /^[ \t]/u.test(line);
			if (index > 0) {
				const isKept = isIndented || wasIndented;
				text += blanks > 0 ? "\n".repeat(blanks + (isKept ? 1 : 0)) : isKept && text ? "\n" : " ";
			}
			text += line;
			blanks = 0;
			wasIndented = isIndented;
		}
		return text;
	}

	/** Collections written like JSON: [a, b] and { a: 1 }. */
	private flow(): Json {
		this.take(BLANKS);
		const first = this.text[this.at] ?? "";
		if (first === "[") {
			return this.flowList();
		}
		if (first === "{") {
			return this.flowMapping();
		}
		if (first === "*") {
			return this.alias();
		}
		if (first === "&") {
			const name = this.take(NAME)?.slice(1) ?? "";
			const value = this.flow();
			this.anchors.set(name, value);
			return value;
		}
		if (first === "!") {
			const isText = this.take(TAG) === "!!str";
			const value = this.flow();
			return isText && typeof value !== "object" ? String(value) : value;
		}
		return first === '"' || first === "'" ? this.quoted() : toScalar(this.flowPlain());
	}

	private flowPlain(): string {
		let text = this.take(FLOW_PLAIN) ?? "";
		for (;;) {
			const start = this.at;
			this.take(BLANKS);
			const more = this.at === start || text === "" ? undefined : this.take(FLOW_PLAIN);
			if (more === undefined) {
				this.at = start;
				return text;
			}
			text += ` ${more}`;
		}
	}

	private isNext(character: string): boolean {
		this.take(BLANKS);
		if (this.text[this.at] !== character) {
			return false;
		}
		this.at += 1;
		return true;
	}

	private flowList(): Array<Json> {
		this.at += 1;
		const items: Array<Json> = [];
		while (!this.isNext("]")) {
			const item = this.flow();
			// A pair inside a list, as in [a: 1], is a mapping of its own.
			items.push(this.isNext(":") ? Object.fromEntries([[String(item), this.flow()]]) : item);
			if (!this.isNext(",") && this.text[this.at] !== "]") {
				this.fail("Expected a comma or ]");
			}
		}
		return items;
	}

	private flowMapping(): Json {
		this.at += 1;
		const fields = new Map<string, Json>();
		const merged: Array<Json> = [];
		while (!this.isNext("}")) {
			const key = this.flow();
			if (typeof key === "object" && key !== null) {
				this.fail("Keys can't be collections");
			}
			const hasValue = this.isNext(":");
			this.take(BLANKS);
			const isBare = !hasValue || /[,}]/u.test(this.text[this.at] ?? "");
			const value = isBare ? null : this.flow();
			if (key === "<<") {
				merged.push(...(Array.isArray(value) ? value : [value]));
			} else {
				fields.set(String(key), value);
			}
			if (!this.isNext(",") && this.text[this.at] !== "}") {
				this.fail("Expected a comma or }");
			}
		}
		return this.merge(fields, merged);
	}
}

/** Files with several documents, split by ---, come back as a list of them. */
export function parseYaml(text: string): Json {
	const clean = text.replace(/^\uFEFF/u, "").replaceAll(/\r\n?/gu, "\n");
	const documents = new YamlReader(clean).documents();
	return documents.length > 1 ? documents : (documents[0] ?? null);
}
