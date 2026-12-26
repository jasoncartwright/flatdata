import { describe, expect, it } from "vitest";

import { parseView, viewQuery } from "../src/view.ts";

describe("view", () => {
	it("survives a round trip", () => {
		const view = {
			version: "abcdef1234",
			tab: "a & b",
			sort: { column: "Price, GBP", descending: true },
			pinned: "naïve=yes",
			filters: { "50% & up": "a=b&c", count: "10," },
		};
		expect(parseView(viewQuery(view))).toEqual(view);
		expect(viewQuery({ filters: {} })).toBe("");
	});

	it("reads the filters flatgithub.com wrote", () => {
		const filters = encodeURIComponent(encodeURI("Home town=St Ives&price=1,5"));
		expect(parseView(`?filters=${filters}`).filters).toEqual({
			"Home town": "St Ives",
			price: "1,5",
		});
	});

	it("ignores nonsense", () => {
		expect(parseView("?sha=../x&sort=name&filters=%25&tab=")).toEqual({ filters: {} });
	});
});
