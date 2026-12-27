import { describe, expect, it } from "vitest";

import { describeColumns, usualPinned } from "../src/data/columns.ts";

function pinnedOf(names: Array<string>, shown = names.map((_, index) => index)): string {
	const columns = describeColumns({ columns: names, rows: [] });
	return names[usualPinned(columns, shown)] ?? "none";
}

describe("the column kept in sight", () => {
	it("is the first", () => {
		expect(pinnedOf(["date", "name"])).toBe("date");
		expect(pinnedOf(["id", "price"])).toBe("id");
		expect(pinnedOf(["paid", "name"])).toBe("paid");
		expect(pinnedOf([])).toBe("none");
	});

	it("is the names when the first is an ID", () => {
		expect(pinnedOf(["id", "slug", "name"])).toBe("name");
		expect(pinnedOf(["PassengerId", "Age", "Name"])).toBe("Name");
		expect(pinnedOf(["country_code", "Full name"])).toBe("Full name");
	});

	it("is never a hidden one", () => {
		expect(pinnedOf(["id", "slug", "name"], [0, 1])).toBe("id");
		expect(pinnedOf(["id", "slug", "name"], [1, 2])).toBe("slug");
	});
});
