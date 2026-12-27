import { describe, expect, it } from "vitest";

import { columnsWith, rowSearch, searchTerms, splitMatches } from "../src/data/search.ts";
import type { Cell } from "../src/data/tables.ts";
import { findPlace } from "../src/sources/index.ts";
import { parseView, viewAddress } from "../src/view.ts";
import { place } from "./helpers.ts";

const ROW: Array<Cell> = ["St Monica's", "1 Stonard Road\nPalmers Green", 1048, null, "a.b (c)"];

function open(path: string): { url?: string; search?: string } {
	const [pathname = "", query = ""] = path.split("?");
	const found = findPlace(pathname, query === "" ? "" : `?${query}`);
	return {
		url: typeof found === "object" && "path" in found ? found.fileRequests()[0]?.url : undefined,
		search: parseView(`?${query}`, pathname).search,
	};
}

describe("searching every column", () => {
	it("finds rows that hold every word, in any column and any case", () => {
		expect(rowSearch("monica GREEN")(ROW)).toBe(true);
		expect(rowSearch("104")(ROW)).toBe(true);
		expect(rowSearch("monica red")(ROW)).toBe(false);
	});

	it("keeps words in quotes together", () => {
		expect(searchTerms('"palmers green" road')).toEqual(["palmers green", "road"]);
		expect(rowSearch('"palmers green"')(ROW)).toBe(true);
		expect(rowSearch('"green palmers"')(ROW)).toBe(false);
	});

	it("takes punctuation as it is", () => {
		expect(rowSearch("a.b (c)")(ROW)).toBe(true);
		expect(rowSearch("a?b")(ROW)).toBe(false);
	});

	it("splits text around what was found", () => {
		expect(splitMatches("Vaccines and a vaccine", "vaccine")).toEqual([
			"",
			"Vaccine",
			"s and a ",
			"vaccine",
			"",
		]);
		expect(splitMatches("abc", "")).toEqual(["abc"]);
	});
});

describe("searches in links", () => {
	it("searches data files", () => {
		expect(open("/github.com/a/b/x.csv?q=Bath")).toMatchObject({ search: "Bath" });
		expect(open("/example.com/x.csv?q=Bath")).toEqual({
			url: "https://example.com/x.csv",
			search: "Bath",
		});
	});

	it("leaves other sites their own q", () => {
		expect(open("/example.com/api?q=Bath")).toEqual({
			url: "https://example.com/api?q=Bath",
			search: undefined,
		});
	});

	it("gives links that reopen the same search", () => {
		const view = { filters: {}, search: "Bath & Wells" };
		expect(open(viewAddress("/example.com/x.csv", view))).toEqual({
			url: "https://example.com/x.csv",
			search: "Bath & Wells",
		});
		// This site could have a q of its own, so the search has to go somewhere else.
		expect(open(viewAddress(place("/example.com/api?q=1").address, view))).toEqual({
			url: "https://example.com/api?q=1",
			search: "Bath & Wells",
		});
	});
});

describe("the columns a search found its words in", () => {
	it("come with those that hold them most often first", () => {
		const rows = [
			["bath", "x", "Bath, Somerset", null],
			["york", "x", "BATH road", 1],
			["ely", "x", "Ely", 2],
		];
		expect(columnsWith("bath", rows)).toEqual([2, 0]);
		expect(columnsWith("bath 2", rows)).toEqual([2, 0, 3]);
		expect(columnsWith("nowhere", rows)).toEqual([]);
	});
});
