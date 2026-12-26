import { describe, expect, it } from "vitest";

import { compareTables } from "../src/data/compare.ts";
import type { Comparison } from "../src/data/compare.ts";
import { readTables } from "../src/data/tables.ts";
import type { Table } from "../src/data/tables.ts";

function table(csv: string): Table {
	const [first = { columns: [], rows: [] }] = readTables(csv, "csv");
	return first;
}

function compare(before: string, after: string, matchBy?: string): Comparison {
	return compareTables(table(before), table(after), matchBy);
}

function kinds({ changes }: Comparison): Array<string> {
	return changes.map((change) => change?.kind ?? "same");
}

describe("comparing versions", () => {
	it("finds added, removed and changed rows", () => {
		const result = compare(
			"id,name,price\n1,a,10\n2,b,20\n3,c,30",
			"id,name,price\n4,d,40\n1,a,10\n3,c,35",
		);
		expect(result.matchedBy).toEqual(["id"]);
		expect(result.counts).toEqual({ added: 1, removed: 1, changed: 1 });
		expect(result.table.rows).toEqual([
			["4", "d", "40"],
			["1", "a", "10"],
			["2", "b", "20"],
			["3", "c", "35"],
		]);
		expect(kinds(result)).toEqual(["added", "same", "removed", "changed"]);
		expect(result.changes[3]?.before).toEqual(new Map([[2, "30"]]));
	});

	it("sees no changes when rows only move", () => {
		const result = compare("id,x\n1,a\n2,b\n3,b", "x,id\nb,3\na,1\nb,2");
		expect(result.counts).toEqual({ added: 0, removed: 0, changed: 0 });
		expect(kinds(result)).toEqual(["same", "same", "same"]);
	});

	it("prefers the column that still matches over one that changed", () => {
		const result = compare("fetched,town\n1,x\n2,y\n3,z", "fetched,town\n7,x\n8,y\n9,z");
		expect(result.matchedBy).toEqual(["town"]);
		expect(result.counts.changed).toBe(3);
	});

	it("matches by two columns when neither is enough", () => {
		const result = compare(
			"country,year,n\nA,2000,1\nA,2001,1\nB,2000,1\nB,2001,1",
			"country,year,n\nA,2000,1\nA,2001,2\nB,2000,1\nB,2001,1",
		);
		expect(result.matchedBy).toEqual(["country", "year"]);
		expect(result.counts).toEqual({ added: 0, removed: 0, changed: 1 });
	});

	it("falls back to whole rows, counting repeats", () => {
		const result = compare("a,b\nx,1\nx,1\ny,2", "a,b\nx,1\ny,2\ny,2\nz,2");
		expect(result.matchedBy).toEqual([]);
		expect(result.counts).toEqual({ added: 2, removed: 1, changed: 0 });
	});

	it("uses the column it is told to, even when values repeat", () => {
		const result = compare("a,b\nx,1\nx,2", "a,b\nx,1\nx,3", "a");
		expect(result.matchedBy).toEqual(["a"]);
		expect(result.counts).toEqual({ added: 0, removed: 0, changed: 1 });
		expect(compare("id,b\n1,1", "id,b\n1,2", "").counts).toEqual({
			added: 1,
			removed: 1,
			changed: 0,
		});
	});

	it("reports new and removed columns without marking every row", () => {
		const result = compare("id,old\n1,x\n2,y", "new,id\n5,1\n6,2");
		expect(result.addedColumns).toEqual(["new"]);
		expect(result.removedColumns).toEqual(["old"]);
		expect(result.counts.changed).toBe(0);
	});

	it("copes with empty versions", () => {
		expect(compare("id,x", "id,x\n1,a").counts.added).toBe(1);
		expect(compare("id,x\n1,a", "id,x").counts.removed).toBe(1);
	});
});
