import { describe, expect, it } from "vitest";

import { compareTables, ownKey } from "../src/data/compare.ts";
import { findRow, toDifference } from "../src/data/history.ts";
import type { Difference } from "../src/data/history.ts";
import { readTables } from "../src/data/tables.ts";
import type { Table } from "../src/data/tables.ts";
import { checkEach, findNextChange, preferPages } from "../src/data/trace.ts";
import type { Look, Step } from "../src/data/trace.ts";
import { describeDifference } from "../src/ui/history.ts";

function table(csv: string): Table {
	const [first = { columns: [], rows: [] }] = readTables(csv, "csv");
	return first;
}

function differ(before: string, after: string): Difference {
	return toDifference(compareTables(table(before), table(after)));
}

/** A list of versions, newest first, that notes which ones are looked at. */
function versions(states: Array<string>): { look: Look; looked: Set<number> } {
	const looked = new Set<number>();
	const look: Look = async (position) => {
		looked.add(position);
		return await Promise.resolve(states[position]);
	};
	return { look, looked };
}

/** Looks for a change in pages of 100 versions, with the first already loaded. */
const searchPages = async (changeAt: number): Promise<{ step: Step; loaded: number }> => {
	const loaded = new Set([1]);
	const step = await findNextChange(
		async (position) => {
			loaded.add(Math.floor(position / 100) + 1);
			return await Promise.resolve(position < changeAt ? "a" : "b");
		},
		0,
		preferPages(100, (page) => loaded.has(page)),
	);
	return { step, loaded: loaded.size };
};

describe("finding the next change", () => {
	it("finds one next to the start, further back, or not at all", async () => {
		expect(await findNextChange(versions(["a", "b"]).look, 0)).toEqual({ newer: 0, older: 1 });
		const states = [...Array<string>(37).fill("a"), "b", "b"];
		expect(await findNextChange(versions(states).look, 0)).toEqual({ newer: 36, older: 37 });
		expect(await findNextChange(versions(["a", "a", "a"]).look, 0)).toEqual({ newer: 2 });
		expect(await findNextChange(versions(["a"]).look, 0)).toEqual({ newer: 0 });
	});

	it("carries on from the last one", async () => {
		const { look } = versions(["a", "b", "b", "b", "c"]);
		expect(await findNextChange(look, 1)).toEqual({ newer: 3, older: 4 });
	});

	it("misses nothing in a short list, even a change that was soon undone", async () => {
		const states = ["a", "a", "b", "a"];
		expect(await findNextChange(versions(states).look, 0)).toEqual({ newer: 3 });
		expect(await findNextChange(versions(states).look, 0, checkEach)).toEqual({
			newer: 1,
			older: 2,
		});
	});

	it("looks at few of a long list", async () => {
		const { look, looked } = versions([...Array<string>(9000).fill("a"), "b"]);
		expect(await findNextChange(look, 0)).toEqual({ newer: 8999, older: 9000 });
		expect(looked.size).toBeLessThan(40);
	});

	it("loads few pages, and none for a change on one it has", async () => {
		expect(await searchPages(95)).toEqual({ step: { newer: 94, older: 95 }, loaded: 1 });
		for (const changeAt of [100, 150, 199, 200, 201, 1234, 5000]) {
			const { step, loaded } = await searchPages(changeAt);
			expect(step).toEqual({ newer: changeAt - 1, older: changeAt });
			expect(loaded).toBeLessThan(15);
		}
	});
});

describe("following a row", () => {
	const PLACES = table("id,name\n1,Bath\n2,Leeds");

	it("finds it by its key", () => {
		expect(findRow(PLACES, [["id", "2"]])).toEqual({
			kind: "found",
			cells: new Map([
				["id", "2"],
				["name", "Leeds"],
			]),
		});
		expect(findRow(PLACES, [["id", "3"]])).toEqual({ kind: "absent" });
		expect(findRow(PLACES, [["slug", "x"]])).toEqual({ kind: "untraceable", column: "slug" });
	});

	it("only has a key when something tells the rows apart", () => {
		expect(ownKey(PLACES)).toBeDefined();
		expect(ownKey(table("a,b\nx,y\nx,y"))).toBeUndefined();
	});
});

describe("summing up a version", () => {
	it("counts rows and names the columns that changed most first", () => {
		const difference = differ(
			"id,name,price\n1,a,10\n2,b,20\n3,c,30\n4,d,40",
			"id,name,price\n1,a,11\n2,bb,21\n3,c,30\n5,e,50",
		);
		expect(difference.columns).toEqual(["price", "name"]);
		expect(describeDifference(difference)).toBe("1 added, 1 removed, 2 changed in price and name");
	});

	it("notices columns coming and going", () => {
		expect(describeDifference(differ("id,a\n1,x\n2,y", "id,b\n1,x\n2,y"))).toBe(
			"new column b, 1 column removed",
		);
		expect(describeDifference(differ("id\n1", "id\n1"))).toBe("No rows changed");
	});
});
