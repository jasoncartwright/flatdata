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

// Matching with a pattern is much quicker than changing the case of every value.
function patternsFor(search: string): Array<RegExp> {
	return searchTerms(search).map((term) => new RegExp(escapePattern(term), "iu"));
}

/** Says whether a row holds every word, in any of its columns. */
export function rowSearch(search: string): (row: Array<Cell>) => boolean {
	const patterns = patternsFor(search);
	return (row) =>
		patterns.every((pattern) => row.some((cell) => !isEmpty(cell) && pattern.test(String(cell))));
}

/** The columns that hold any of the words in these rows, with those that do most often first. */
export function columnsWith(search: string, rows: Array<Array<Cell>>): Array<number> {
	const patterns = patternsFor(search);
	const counts = new Map<number, number>();
	for (const row of rows) {
		for (const [index, cell] of row.entries()) {
			if (!isEmpty(cell) && patterns.some((pattern) => pattern.test(String(cell)))) {
				counts.set(index, (counts.get(index) ?? 0) + 1);
			}
		}
	}
	return [...counts].toSorted(([a, some], [b, more]) => more - some || a - b).map(([at]) => at);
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
