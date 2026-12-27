/**
 * Picks things out of XML. Background threads have no XML parser, but what spreadsheets hold is regular
 * enough to do without.
 */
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
