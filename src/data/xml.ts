/** Picks things out of XML, as background threads have no parser for it. */
const MAX_CODE_POINT = 0x10_ff_ff;

const NAMED = new Map([
	["amp", "&"],
	["lt", "<"],
	["gt", ">"],
	["quot", '"'],
	["apos", "'"],
]);
const ENTITY = /&(?:#x(?<hex>[\da-f]+)|#(?<decimal>\d+)|(?<name>\w+));/giu;
const ATTRIBUTE = /(?<name>[\w:-]+)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/gu;

export function decode(text: string): string {
	return text.includes("&")
		? text.replaceAll(ENTITY, (whole, hex?: string, decimal?: string, name?: string) => {
				if (name !== undefined) {
					return NAMED.get(name) ?? whole;
				}
				const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
				return code <= MAX_CODE_POINT ? String.fromCodePoint(code) : whole;
			})
		: text;
}

export function attributesOf(tag: string): Map<string, string> {
	return new Map(
		[...tag.matchAll(ATTRIBUTE)].map(({ groups = {} }): [string, string] => [
			groups.name ?? "",
			decode(groups.double ?? groups.single ?? ""),
		]),
	);
}

export function findTags(xml: string, name: string): Array<Map<string, string>> {
	const tags = xml.match(new RegExp(`<(?:\\w+:)?${name}\\s[^>]*>`, "gu")) ?? [];
	return tags.map(attributesOf);
}

export interface Element {
	/** Without the prefix that says which standard it is from. */
	name: string;
	/** All of the opening tag, for its attributes. */
	tag: string;
	/** Everything inside it, as it is written in the file. */
	inner: string;
	/** Those that nobody has taken. */
	children: Array<Element>;
}

/** Reads an element once it ends. It is dropped if this returns true, so that big files fit in memory. */
export type Take = (element: Element, parents: ReadonlyArray<Element>) => boolean;

const ASIDES = [
	["<!--", "-->"],
	["<![CDATA[", "]]>"],
	["<?", "?>"],
] as const;
const NOT_CLOSED = "The file is damaged or incomplete.";

/** Where a tag ends, which isn't at a > that is in quotes. */
function endOfTag(xml: string, start: number): number {
	let at = start;
	for (;;) {
		const end = xml.indexOf(">", at);
		const quote = /["']/u.exec(end === -1 ? "" : xml.slice(at, end));
		if (end === -1 || !quote) {
			return end;
		}
		const close = xml.indexOf(quote[0], at + quote.index + 1);
		if (close === -1) {
			return -1;
		}
		at = close + 1;
	}
}

/** Goes through any XML, however its elements are nested, and returns the outermost one. */
export function readElements(xml: string, take: Take): Element | undefined {
	const open: Array<Element & { start: number }> = [];
	let root: Element | undefined;
	let at = xml.indexOf("<");
	while (at !== -1) {
		const aside = ASIDES.find(([start]) => xml.startsWith(start, at));
		const end = aside ? xml.indexOf(aside[1], at) : endOfTag(xml, at);
		if (end === -1) {
			throw new Error(NOT_CLOSED);
		}
		const tag = xml.slice(at + 1, end);
		const [, slash = "", name = ""] = /^(\/?)(?:[^\s/:]+:)?([^\s/:]+)/u.exec(tag) ?? [];
		if (aside || tag.startsWith("!")) {
			// Neither starts nor ends an element.
		} else if (slash === "") {
			const element = { name, tag, inner: "", children: [], start: end + 1 };
			root ??= element;
			if (!tag.endsWith("/")) {
				open.push(element);
			} else if (!take(element, open)) {
				open.at(-1)?.children.push(element);
			}
		} else {
			// Some programs forget to close an element, so close any that are inside this one.
			const depth = open.findLastIndex((element) => element.name === name);
			while (depth !== -1 && open.length > depth) {
				const element = open.pop();
				if (element) {
					element.inner = xml.slice(element.start, at);
					if (!take(element, open)) {
						open.at(-1)?.children.push(element);
					}
				}
			}
		}
		at = xml.indexOf("<", end + 1);
	}
	if (open.length > 0) {
		throw new Error(NOT_CLOSED);
	}
	return root;
}

/** The words in an element, without any tags among them. */
export function textOf({ inner }: Element): string {
	return (
		inner.includes("<")
			? inner
					.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/u)
					.map((part) =>
						part.startsWith("<![CDATA[")
							? part.slice(9, -3)
							: decode(part.replaceAll(/<!--[\s\S]*?-->|<[^>]*>/gu, "")),
					)
					.join("")
			: decode(inner)
	).trim();
}

export function childOf(element: Element, name: string): Element | undefined {
	return element.children.find((child) => child.name === name);
}
