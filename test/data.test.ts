import { describe, expect, it } from "vitest";

import { arrange, describeColumns } from "../src/data/columns.ts";
import { parseDelimited, sniffDelimiter } from "../src/data/delimited.ts";
import { guessFormat, isDataFile } from "../src/data/format.ts";
import { readTables } from "../src/data/tables.ts";
import type { Table } from "../src/data/tables.ts";

function read(value: unknown): Array<Table> {
	return readTables(JSON.stringify(value), "json");
}

function typesOf(csv: string): Array<string> {
	const [table = { columns: [], rows: [] }] = readTables(csv, "csv");
	return describeColumns(table).map(({ type }) => type);
}

describe("CSV", () => {
	it.each([
		[
			"plain rows",
			"a,b\n1,2\n",
			[
				["a", "b"],
				["1", "2"],
			],
		],
		[
			"Windows line endings",
			"a,b\r\n1,2\r\n",
			[
				["a", "b"],
				["1", "2"],
			],
		],
		[
			"old Mac line endings",
			"a,b\r1,2",
			[
				["a", "b"],
				["1", "2"],
			],
		],
		[
			"quoted delimiters and lines",
			'"a,b","c\nd"\n1,2',
			[
				["a,b", "c\nd"],
				["1", "2"],
			],
		],
		["quotes within quotes", '"say ""hi""",""\n', [['say "hi"', ""]]],
		[
			"empty fields",
			"a,,\n,,c",
			[
				["a", "", ""],
				["", "", "c"],
			],
		],
		["a delimiter at the very end", "a,b,", [["a", "b", ""]]],
		[
			"blank lines",
			"a,b\n\n1,2\n\n",
			[
				["a", "b"],
				["1", "2"],
			],
		],
		["a quote that is never closed", 'a,"b\n1,2', [["a", "b\n1,2"]]],
		["quotes inside plain fields", '5" pipe,x', [['5" pipe', "x"]]],
		["nothing", "", []],
	])("reads %s", (_, text, rows) => {
		expect(parseDelimited(text, ",")).toEqual(rows);
	});

	it("works out the delimiter", () => {
		expect(sniffDelimiter("a;b;c\n1,5;2;3\n")).toBe(";");
		expect(sniffDelimiter("a\tb\n1\t2\n")).toBe("\t");
		expect(sniffDelimiter("name\nx\n")).toBe(",");
	});

	it("copes with uneven rows and repeated names", () => {
		const [table] = readTables("a,a,\n1,2,3,4\n5\n", "csv");
		expect(table?.columns).toEqual(["a", "a (2)", "Column 3", "Column 4"]);
		expect(table?.rows).toHaveLength(2);
	});
});

describe("JSON", () => {
	it("shows a list of objects, with nested ones as extra columns", () => {
		expect(
			read([
				{ a: 1, b: { c: 2 } },
				{ d: [1], a: null },
			]),
		).toEqual([
			{
				columns: ["a", "b.c", "d"],
				rows: [
					[1, 2],
					[null, null, "[1]"],
				],
			},
		]);
	});

	it("shows each list in an object as a tab", () => {
		const tables = read({ updated: "today", people: [{ a: 1 }], places: ["x"] });
		expect(tables.map(({ name }) => name)).toEqual(["people", "places"]);
		expect(tables[1]).toMatchObject({ columns: ["value"], rows: [["x"]] });
	});

	it("finds lists one level down", () => {
		const nations = { wales: { events: [{ a: 1 }] }, scotland: { events: [{ a: 2 }] } };
		expect(read(nations).map(({ name }) => name)).toEqual(["wales.events", "scotland.events"]);
	});

	it("shows objects of objects as rows", () => {
		expect(read({ x: { a: 1 }, y: { a: 2 } })[0]).toEqual({
			columns: ["id", "a"],
			rows: [
				["x", 1],
				["y", 2],
			],
		});
	});

	it("shows anything else as names and values", () => {
		expect(read({ a: 1, b: { c: true } })[0]?.rows).toEqual([
			["a", 1],
			["b.c", true],
		]);
		expect(read(7)[0]?.rows).toEqual([[7]]);
		expect(read([[1, 2], [3]])[0]?.columns).toEqual(["Column 1", "Column 2"]);
	});
});

describe("formats", () => {
	it("leaves settings files out", () => {
		expect(isDataFile("data/x.GeoJSON")).toBe(true);
		expect(isDataFile("web/package.json")).toBe(false);
		expect(isDataFile(".github/x.json")).toBe(false);
		expect(isDataFile("README.md")).toBe(false);
	});

	it("guesses when there is no extension", () => {
		expect(guessFormat("application/json; charset=utf-8", "")).toBe("json");
		expect(guessFormat("text/plain", ' [{"a":1}]')).toBe("json");
		expect(guessFormat("text/csv", "a,b")).toBe("csv");
	});
});

describe("columns", () => {
	it("works out what each holds", () => {
		expect(
			typesOf('n,d,t,phone\n1.5,2024-01-02,x,0123\n"1,000",2024-01-02T10:00:00Z,2,0456\n,,,'),
		).toEqual(["number", "date", "text", "text"]);
	});

	const [table = { columns: [], rows: [] }] = readTables(
		"name,n,d\nitem 10,3,2023-12-31\nItem 2,,2024-01-01\nother,20,2024-12-31 23:00\n,1,\n",
		"csv",
	);
	const columns = describeColumns(table);
	const order = (view: Partial<Parameters<typeof arrange>[2]>): Array<number> =>
		arrange(table, columns, { filters: {}, ...view });

	it("needs every value to fit the type", () => {
		expect(typesOf("a,b,c,d\n1,2024-01-01,,\n2024-01-01,1,5,\n,2,,")).toEqual([
			"text",
			"text",
			"number",
			"text",
		]);
	});

	it("keeps rows that sort the same in the order they came", () => {
		const names = readTables("name\nbob\nAnn\nBob\nann\nitem 10\nitem 9", "csv")[0];
		if (!names) {
			throw new Error("There should be a table");
		}
		const sort = (descending: boolean): Array<number> =>
			arrange(names, describeColumns(names), { sort: { column: "name", descending }, filters: {} });
		expect(sort(false)).toEqual([1, 3, 0, 2, 5, 4]);
		expect(sort(true)).toEqual([4, 5, 0, 2, 1, 3]);
	});

	it("sorts, with empty cells always last", () => {
		expect(order({ sort: { column: "n", descending: false } })).toEqual([3, 0, 2, 1]);
		expect(order({ sort: { column: "n", descending: true } })).toEqual([2, 0, 3, 1]);
		expect(order({ sort: { column: "name", descending: false } })).toEqual([1, 0, 2, 3]);
		expect(order({ sort: { column: "gone", descending: false } })).toEqual([0, 1, 2, 3]);
	});

	it("filters", () => {
		expect(order({ filters: { name: "ITEM" } })).toEqual([0, 1]);
		expect(order({ filters: { n: "2,10" } })).toEqual([0]);
		expect(order({ filters: { n: ",3" } })).toEqual([0, 3]);
		expect(order({ filters: { d: "2024,2024" } })).toEqual([1, 2]);
		expect(order({ filters: { n: "-" } })).toEqual([0, 1, 2, 3]);
		expect(order({ filters: { constructor: "x" } })).toEqual([0, 1, 2, 3]);
	});
});
