import { describe, expect, it } from "vitest";

import { describeLink } from "../src/ui/share.ts";

describe("what a link keeps", () => {
	it("is put into words", () => {
		expect(describeLink({ filters: {} })).toBe("Opens this file");
		expect(describeLink({ filters: { a: "1", b: "" } })).toBe("Opens this file with your filter");
		expect(
			describeLink({
				version: "abcdef1",
				search: "x",
				sort: { column: "a", descending: false },
				filters: { a: "1", b: "2" },
				columns: ["a"],
				map: "",
			}),
		).toBe("Opens this version with your search, 2 filters, sort, choice of columns and map");
	});
});
