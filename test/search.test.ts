import { describe, expect, it } from "vitest";

import { rowSearch, searchTerms, splitMatches } from "../src/data/search.ts";
import type { Cell } from "../src/data/tables.ts";
import { findPlace } from "../src/sources/index.ts";
import { parseView, viewAddress } from "../src/view.ts";

const ROW: Array<Cell> = ["St Monica's", "1 Stonard Road\nPalmers Green", 1048, null, "a.b (c)"];

function open(path: string): { url?: string; search?: string } {
	const [pathname = "", query = ""] = path.split("?");
	const place = findPlace(pathname, query === "" ? "" : `?${query}`);
	return {
		url: typeof place === "object" && "path" in place ? place.fileRequests()[0]?.url : undefined,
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
		const files = { "/example.com/api": "https://example.com/api" };
		for (const [address, url] of Object.entries(files)) {
			expect(open(viewAddress(address, view))).toEqual({ url, search: "Bath & Wells" });
		}
	});
});
