/** Turns the HTML that some files have in their values into plain text and data. */
import { decode } from "./xml.ts";

const HTML = /<\/?[a-z][^>]*>|&(?:#\w+|\w+);/iu;
const ROW = /<tr\b[^>]*>(?<inside>(?:(?!<tr\b)[\s\S])*?)<\/tr>/giu;
const CELL = /<t[dh]\b[^>]*>(?<inside>[\s\S]*?)<\/t[dh]>/giu;
const MAX_NAME = 60;
/** The names for characters that turn up most, beyond those that XML has. */
const CHARACTERS = new Map([
	["nbsp", " "],
	["deg", "°"],
	["ndash", "–"],
	["mdash", "—"],
	["lsquo", "‘"],
	["rsquo", "’"],
	["ldquo", "“"],
	["rdquo", "”"],
	["hellip", "…"],
	["bull", "•"],
	["middot", "·"],
	["copy", "©"],
	["pound", "£"],
	["euro", "€"],
]);

function addressIn(tag: string, name: string): string {
	const pattern = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "iu");
	const [, double, single] = pattern.exec(tag) ?? [];
	const address = double ?? single ?? "";
	return /^https?:/iu.test(address) ? address : "";
}

/** Keeps where links go, and the addresses of pictures. */
export function htmlToText(html: string): string {
	if (!HTML.test(html)) {
		return html.trim().replaceAll(/[ \t]*\n[ \t]*/gu, "\n");
	}
	const text = html
		.replaceAll(/<!--[\s\S]*?-->|<(head|style|script)\b[\s\S]*?<\/\1>/giu, "")
		.replaceAll(/\s+/gu, " ")
		.replaceAll(/<img\b[^>]*>/giu, (tag) => ` ${addressIn(tag, "src")} `)
		.replaceAll(/(<a\b[^>]*>)(.*?)<\/a>/giu, (_, tag: string, words: string) => {
			const address = addressIn(tag, "href");
			return address === "" || words.includes(address) ? words : `${words} ${address} `;
		})
		.replaceAll(/<\/t[dh]>/giu, " ")
		.replaceAll(/<(?:br|hr|\/?(?:p|div|tr|li|ul|ol|dl|dt|dd|table|h\d))\b[^>]*>/giu, "\n")
		.replaceAll(/<\/?[a-z][^>]*>/giu, "")
		.replaceAll(/&(\w+);/gu, (whole, name: string) => CHARACTERS.get(name) ?? whole);
	return decode(text)
		.split("\n")
		.map((line) => line.replaceAll(/\s+/gu, " ").trim())
		.filter((line) => line !== "")
		.join("\n");
}

export interface HtmlTable {
	/** The names and values in rows of two cells. */
	pairs: Array<[name: string, value: string]>;
	/** Everything else. */
	rest: string;
}

/** Many maps have their data in an HTML table, with a name and a value in each row. */
export function readHtmlTable(html: string): HtmlTable {
	const pairs: HtmlTable["pairs"] = [];
	const rest = html.replaceAll(ROW, (row, inside: string) => {
		const cells = Array.from(inside.matchAll(CELL), ({ groups }) =>
			htmlToText(groups?.inside ?? ""),
		);
		const [name = "", value = ""] = cells;
		if (cells.length !== 2 || name === "" || name.length > MAX_NAME || name.includes("\n")) {
			return row;
		}
		pairs.push([name.replace(/:$/u, ""), value]);
		return "";
	});
	return { pairs, rest };
}
