import { describe, expect, it } from "vite-plus/test";
import { readTables } from "../src/data/tables.ts";
import type { Table } from "../src/data/tables.ts";

function read(lines: Array<string>, isWhole = false): Table {
	const [table = { columns: [], rows: [] }] = readTables(lines.join("\n"), "csv", isWhole);
	return table;
}

const TABLE = ["Town,Region,Homes", "Leeds,North,10", "York,North,20", "Bath,South,30"];
const COLUMNS = ["Town", "Region", "Homes"];

describe("CSV files with lines above the headings", () => {
	it("opens the World Bank's files at their headings", () => {
		const table = read([
			'"Data Source","World Development Indicators",',
			"",
			'"Last Updated Date","2026-12-16",',
			"",
			'"Country Name","Country Code","Indicator Name","1960","1961",',
			'"Aruba","ABW","Population, total","54922","55578",',
			'"Angola","AGO","Population, total","5231654","5301583",',
			'"Albania","ALB","Population, total","1608800","",',
		]);
		expect(table.columns).toEqual([
			"Country Name",
			"Country Code",
			"Indicator Name",
			"1960",
			"1961",
		]);
		expect(table.rows[2]).toEqual(["Albania", "ALB", "Population, total", "1608800", null]);
		expect(table.sheet).toEqual({
			shows: "table",
			notes: ["Data Source: World Development Indicators", "Last Updated Date: 2026-12-16"],
			isAside: false,
		});
	});

	it.each([
		["a title", ["Homes in 2024"], ["Homes in 2024"]],
		["a title with a comma after it for each column", ["Homes in 2024,,", ",,"], ["Homes in 2024"]],
		["a blank row", [",,"], []],
		[
			"comments",
			["# Homes, by town", "# ---", "# Source: a survey"],
			["Homes, by town", "Source: a survey"],
		],
		[
			"several lines about the file",
			Array.from({ length: 3 }, (_, line) => `Fact ${String(line)}:`),
			Array.from({ length: 3 }, (_, line) => `Fact ${String(line)}:`),
		],
	])("looks below %s", (_, above, notes) => {
		const table = read([...above, ...TABLE]);
		expect(table.columns).toEqual(COLUMNS);
		expect(table.rows).toHaveLength(3);
		expect(table.sheet?.notes).toEqual(notes);
	});

	it("keeps what is written under the table out of its rows", () => {
		const table = read(["Homes", ...TABLE, ",,", "Rounded to the nearest ten,,"]);
		expect(table.rows).toHaveLength(3);
		expect(table.sheet?.notes).toEqual(["Homes", "Rounded to the nearest ten"]);
	});

	it("works out what is between the values below a title", () => {
		const table = read(["Homes in 2024", ...TABLE.map((line) => line.replaceAll(",", ";"))]);
		expect(table.columns).toEqual(COLUMNS);
	});

	it("goes by the line that tells Excel what is between the values", () => {
		const table = read(["sep=;", "Town;Homes", "Leeds, North;1"]);
		expect(table).toEqual({ columns: ["Town", "Homes"], rows: [["Leeds, North", "1"]] });
	});

	it("takes the headings from the last comment, when they are on it", () => {
		const [first = "", ...rows] = TABLE;
		const table = read(["# Homes", `# ${first}`, ...rows]);
		expect(table.columns).toEqual(COLUMNS);
		expect(table.rows).toHaveLength(3);
	});

	it("names columns from a row above, when only some have headings of two rows", () => {
		const table = read([
			"Town,Homes,,,",
			",Flats,Houses,Boats,Total",
			"Leeds,1,2,3,6",
			"York,2,3,4,9",
			"Bath,3,4,5,12",
		]);
		expect(table.columns).toEqual(["Town", "Flats", "Houses", "Boats", "Total"]);
	});

	it("shows the whole file when asked to", () => {
		const table = read(["Homes", ...TABLE], true);
		expect(table.columns).toEqual(["A", "B", "C"]);
		expect(table.rows).toHaveLength(5);
		expect(table.sheet?.shows).toBe("whole");
	});
});

describe("CSV files that start with their headings", () => {
	it.each([
		["ordinary ones", TABLE],
		["a gap for row names", [",x", "a,1", "b,2", "c,3"]],
		[
			"columns with no headings",
			["Town,Region,,", "Leeds,North,1,2", "York,North,2,3", "Bath,South,3,4"],
		],
		[
			"headings for only half of the columns",
			["Town,Region,,", "Leeds,North,a,b", "York,East,c,d", "Bath,West,e,f"],
		],
		["a list with commas in it", ["name", "Smith, John", "Doe, Jane", "Roe, Sam"]],
		["a list of tags", ["tags", "red,green,blue", "red,blue,green", "green,red,blue"]],
		["nothing but words", ["Town,Region", "Leeds,North", "York,North", "Bath,South"]],
		[
			"a # in the first heading",
			["#id,town,region", "a,Leeds,North", "b,York,North", "c,Bath,South"],
		],
		["numbers and no headings", ["1,2,3", "4,5,6", "7,8,9"]],
		["two columns of facts", ["Title,Prices", "Unit,%", "Released,", "1989,5.2", "1990,7.0"]],
	])("leaves alone %s", (_, lines) => {
		const table = read(lines);
		expect(table.sheet).toBeUndefined();
		expect(table.rows).toHaveLength(lines.length - 1);
		expect(table.columns[0]).toBe(lines[0]?.split(",")[0] || "Column 1");
	});
});
