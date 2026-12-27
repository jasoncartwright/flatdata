import { describe, expect, it } from "vitest";

import { parseView, viewQuery, lineHash, parseLine } from "../src/view.ts";

describe("view", () => {
	it("survives a round trip", () => {
		const view = {
			version: "abcdef1234",
			tab: "a & b",
			sort: { column: "Price, GBP", descending: true },
			pinned: "naïve=yes",
			map: "lat, north,lng",
			pictures: ["image", "Logo, 50%"],
			filters: { "50% & up": "a=b&c", count: "10,", kind: "=a,b\nc=d\n" },
			compare: "previous",
			matchBy: "",
			only: "changed" as const,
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

	it("drops comparison settings when there is no comparison", () => {
		expect(parseView("?matchBy=id&changes=added")).toEqual({ filters: {} });
		expect(parseView("?compare=nope")).toEqual({ filters: {} });
	});

	it("tells no pinned column from the usual one", () => {
		expect(parseView(viewQuery({ filters: {}, pinned: "" }))).toEqual({ filters: {}, pinned: "" });
		expect(parseView("")).toEqual({ filters: {} });
	});

	it("tells a map with no columns named from no map", () => {
		expect(parseView("?map")).toEqual({ filters: {}, map: "" });
		expect(parseView(viewQuery({ filters: {}, map: "" }))).toEqual({ filters: {}, map: "" });
	});

	it("ignores nonsense", () => {
		expect(parseView("?sha=../x&sort=name&filters=%25&tab=")).toEqual({ filters: {} });
	});

	it("reads and writes the row an address points to", () => {
		expect(parseLine("#L19")).toBe(19);
		expect(parseLine(lineHash(1048))).toBe(1048);
		expect(["", "#", "#L", "#L0", "#L-1", "#L1.5", "#19", "#xL1"].map(parseLine)).toEqual(
			Array.from({ length: 8 }),
		);
		expect(lineHash()).toBe("");
	});
});
