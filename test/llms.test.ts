import { describe, expect, it } from "vitest";

import text from "../public/llms.txt?raw";
import { findPlace } from "../src/sources/index.ts";
import { parseView, VIEW_PARAMS, viewQuery } from "../src/view.ts";

function viewOf(query: string): ReturnType<typeof parseView> {
	return parseView(query, "/example.com/x.csv");
}

function urlOf(path: string, search: string): string | undefined {
	const place = findPlace(path, search);
	return typeof place === "object" && "fileRequests" in place
		? place.fileRequests()[0]?.url
		: undefined;
}

describe("llms.txt", () => {
	it("describes every parameter", () => {
		for (const name of VIEW_PARAMS) {
			expect(text).toContain(`- \`${name}\`: `);
		}
	});

	it("only gives addresses that open something", () => {
		const addresses = [...text.matchAll(/https:\/\/flatdata\.app\/[^\s`)]+/gu)];
		expect(addresses.length).toBeGreaterThan(10);
		for (const [address] of addresses) {
			const { pathname, search } = new URL(address);
			expect(typeof findPlace(pathname, search), address).toBe("object");
		}
	});

	it("gives filters that mean what it says", () => {
		const exact = "?filters=country%3D%253DWales%0AScotland";
		expect(text).toContain(exact);
		expect(viewOf(exact).filters).toEqual({ country: "=Wales\nScotland" });
		expect(viewOf(viewQuery(viewOf(exact)))).toEqual(viewOf(exact));
		expect(viewOf("?filters=address%3Dlondon").filters).toEqual({ address: "london" });
		expect(viewOf("?filters=Year%3D1990,2000").filters).toEqual({ Year: "1990,2000" });
		const hidden = "?filters=location%3D!%253DWorld%0AEurope";
		expect(text).toContain(hidden);
		expect(viewOf(hidden).filters).toEqual({ location: "!=World\nEurope" });
		expect(viewOf(viewQuery(viewOf(hidden)))).toEqual(viewOf(hidden));
		const both = "?filters=Year%3D1990,2000%0A!%253D1995";
		expect(text).toContain(both);
		expect(viewOf(both).filters).toEqual({ Year: "1990,2000\n!=1995" });
		expect(viewOf("?filters=location%3D!world").filters).toEqual({ location: "!world" });
		expect(viewOf("?q=%22baptist%20church%22%20london").search).toBe('"baptist church" london');
	});

	it("keeps a file's own query apart from the page's", () => {
		expect(urlOf("/example.com/export", "?format=csv&id=3&sort=name,asc")).toBe(
			"https://example.com/export?format=csv&id=3",
		);
		expect(urlOf("/example.com/export%3Fsort%3Dprice", "?sort=name,asc")).toBe(
			"https://example.com/export?sort=price",
		);
	});
});
