/** Searching every column at once. */
import { isEmpty } from "./columns.ts";
import type { Cell } from "./tables.ts";

const TERM = /"(?<phrase>[^"]+)"|\S+/gu;

/** Splits a search into words, keeping those in quotes together. */
export function searchTerms(search: string): Array<string> {
	return [...search.matchAll(TERM)].map((match) => match.groups?.phrase ?? match[0]);
}

function escapePattern(text: string): string {
	return text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
}

/** Says whether a row holds every word, in any of its columns. */
export function rowSearch(search: string): (row: Array<Cell>) => boolean {
	// Matching with a pattern is much quicker than changing the case of every value.
	const patterns = searchTerms(search).map((term) => new RegExp(escapePattern(term), "iu"));
	return (row) =>
		patterns.every((pattern) => row.some((cell) => !isEmpty(cell) && pattern.test(String(cell))));
}

/** Splits text around the words searched for. Every second part is one of them. */
export function splitMatches(text: string, search: string): Array<string> {
	const terms = searchTerms(search);
	if (terms.length === 0) {
		return [text];
	}
	const longestFirst = terms.toSorted((a, b) => b.length - a.length);
	return text.split(new RegExp(`(${longestFirst.map(escapePattern).join("|")})`, "iu"));
}
