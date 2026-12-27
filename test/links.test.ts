import { describe, expect, it } from "vitest";

import headers from "../public/_headers?raw";
import { describeColumns } from "../src/data/columns.ts";
import { isPictureLink, pictureSource } from "../src/data/links.ts";

describe("links to pictures", () => {
	it.each([
		"https://example.com/a.jpg",
		"http://example.com/A.JPEG",
		"https://example.com/a.png?width=200",
		"https://example.com/a.webp/revision/latest",
		"https://example.com/show?file=a.gif&size=2",
	])("include %s", (link) => {
		expect(isPictureLink(link)).toBe(true);
	});

	it.each([
		"https://example.com/",
		"https://example.png/about",
		"https://example.com/a.pngs",
		"https://example.com/a.jpg.html",
		"https://example.com/page#a.jpg",
		"a.jpg",
		"see https://example.com/a.jpg",
		"https://[/a.jpg",
	])("leave out %s", (link) => {
		expect(isPictureLink(link)).toBe(false);
	});

	it("are loaded securely", () => {
		expect(pictureSource("HTTP://example.com/http:/a.jpg")).toBe("https://example.com/http:/a.jpg");
	});

	it("are allowed on every page, embeds included", () => {
		expect(headers.match(/img-src [^;]*https:;/gu)).toHaveLength(2);
	});

	it("are offered for columns that are mostly links", () => {
		const columns = ["photo", "note", "id", "none"];
		const rows = [
			["https://example.com/1", "https://example.com/1", "1", ""],
			["", "one", "2", ""],
			["https://example.com/2", "two", "3", ""],
		];
		expect(describeColumns({ columns, rows }).map(({ hasLinks }) => hasLinks)).toEqual([
			true,
			undefined,
			undefined,
			undefined,
		]);
	});
});
