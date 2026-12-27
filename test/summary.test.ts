import { describe, expect, it } from "vitest";

import { countShown, drawChart, isWorthAdding, summarise } from "../src/data/charts.ts";
import {
	arrange,
	countDistinct,
	describeColumns,
	exactFilter,
	countValues,
	dropValue,
	hideValue,
	splitHidden,
	suggestValues,
	joinHidden,
	MAX_CHOICES,
} from "../src/data/columns.ts";
import { exportRows } from "../src/data/export.ts";
import { readTables } from "../src/data/tables.ts";
import { barFilter } from "../src/ui/column-summary.ts";
import { formatShare } from "../src/ui/dom.ts";
import { describeFilter, filterParts, plainNumber } from "../src/ui/filters.ts";
import { table } from "./helpers.ts";

const PLACES = table("nation,people\nWales,10\nEngland,20\n,30\nEngland,1000");

function rows(count: number): string {
	return `n\n${Array.from({ length: count }, (_, index) => `v${String(index)}`).join("\n")}`;
}

describe("choices", () => {
	it("lists the values of a column with few of them", () => {
		const [nation] = describeColumns(PLACES);
		expect(nation?.values).toEqual([
			{ value: "England", count: 2 },
			{ value: "Wales", count: 1 },
			{ value: "", count: 1 },
		]);
	});

	it("lists the most common first, but charts numbers in their own order", () => {
		const data = table("n\n4\n8\n10\n8\n10\n10\n");
		const [column] = describeColumns(data);
		expect(column?.values?.map(({ value }) => value)).toEqual(["10", "8", "4"]);
		const chart = column && drawChart(data, column, 0);
		expect(chart?.labels.map(({ from }) => from)).toEqual(["4", "8", "10"]);
	});

	it("stops offering them past the limit", () => {
		expect(describeColumns(table(rows(MAX_CHOICES)))[0]?.values).toHaveLength(MAX_CHOICES);
		const [more] = describeColumns(table(rows(MAX_CHOICES + 1)));
		expect(more?.values).toBeUndefined();
		expect(more?.distinct).toBe(MAX_CHOICES + 1);
	});

	it("filters by exact values, including empty ones and numbers", () => {
		const columns = describeColumns(PLACES);
		const show = (filters: Record<string, string>): Array<number> =>
			arrange(PLACES, columns, { filters });
		expect(show({ nation: exactFilter(["Wales", ""]) })).toEqual([0, 2]);
		expect(show({ people: exactFilter(["10"]) })).toEqual([0]);
		expect(show({ nation: exactFilter([]) })).toEqual([0, 1, 2, 3]);
	});

	it("hides rows with a filter that starts with !", () => {
		const data = table("place,n\nWorld,1\nWorld Bank,5\nWales,9\n,");
		const columns = describeColumns(data);
		const show = (filters: Record<string, string>): Array<number> =>
			arrange(data, columns, { filters });
		expect(show({ place: "!world" })).toEqual([2, 3]);
		expect(show({ place: "! world" })).toEqual([2, 3]);
		expect(show({ place: "!=World" })).toEqual([1, 2, 3]);
		expect(show({ place: joinHidden("", ["World", "Wales"]) })).toEqual([1, 3]);
		expect(show({ place: "!=" })).toEqual([0, 1, 2]);
		expect(show({ n: "!4,6" })).toEqual([0, 2, 3]);
		expect(show({ n: "!=5" })).toEqual([0, 2, 3]);
		for (const halfTyped of ["!", "!,", "!-"]) {
			expect(show({ n: halfTyped })).toEqual([0, 1, 2, 3]);
		}
		expect(show({ place: "!" })).toEqual([0, 1, 2, 3]);
		expect(joinHidden("", [])).toBe("");
	});
});

describe("hiding values", () => {
	const data = table("place,n\nWorld,1\nWorld Bank,5\nWales,9\nWales,7\n,");
	const columns = describeColumns(data);
	const show = (filters: Record<string, string>): Array<number> =>
		arrange(data, columns, { filters });

	it("goes with any other filter", () => {
		expect(show({ place: hideValue("wor", "World") })).toEqual([1]);
		expect(show({ place: hideValue("!wor", "") })).toEqual([2, 3]);
		expect(show({ n: hideValue(hideValue("5,", "9"), "5") })).toEqual([3]);
	});

	it("adds to those hidden, and takes away from those shown", () => {
		expect(hideValue("", "a")).toBe("!=a");
		expect(hideValue("!=a", "b")).toBe("!=a\nb");
		expect(hideValue("!=a", "a")).toBe("!=a");
		expect(hideValue("=a\nb", "a")).toBe("=b");
		expect(hideValue("=a", "a")).toBe("!=a");
		expect(splitHidden("1,5\n!=2\n3")).toEqual({ main: "1,5", hidden: ["2", "3"] });
	});

	it("takes out one value at a time", () => {
		expect(dropValue("5,\n!=7\n8", "7")).toBe("5,\n!=8");
		expect(dropValue("5,\n!=8", "8")).toBe("5,");
		expect(dropValue("=a\nb\n", "")).toBe("=a\nb");
		expect(dropValue("=a", "a")).toBe("");
	});

	it("can be undone one at a time", () => {
		const [place, n] = columns;
		const parts = (column: typeof place, filter: string): Array<Array<string>> =>
			column
				? filterParts(column, filter).map(({ wording, rest }) => [wording.join("|"), rest])
				: [];
		expect(parts(place, "wor\n!=World\n")).toEqual([
			["place contains |“wor”", "!=World\n"],
			["place: not |World", "wor\n!="],
			["place: not |(empty)", "wor\n!=World"],
		]);
		expect(parts(n, "!=5")).toEqual([["n: not |5", ""]]);
		const many = joinHidden(
			"1,",
			Array.from({ length: 9 }, (_, index) => String(index)),
		);
		expect(parts(n, many)[1]).toEqual(["n: not |9 values", "1,"]);
	});

	it("suggests values that come up often", () => {
		const all = countValues(
			table(`a\n${"World\nUnderworld\nUnderworld\nWorld Bank\n".repeat(2)}`),
			0,
		);
		expect(all && suggestValues(all, "world", []).values.map(({ value }) => value)).toEqual([
			"World",
			"World Bank",
			"Underworld",
		]);
		expect(all && suggestValues(all, "world", ["World"]).values).toHaveLength(2);
		expect(countValues(table("a\nx\ny\nz"), 0)).toBeUndefined();
	});
});

describe("column notes", () => {
	it("knows when every row holds the same value", () => {
		const [same, gaps] = describeColumns(table("a,b\nx,y\nx,\nx,y"));
		expect(same?.constant).toBe("x");
		expect(gaps?.constant).toBeUndefined();
	});

	it("counts past the first look", () => {
		expect(countDistinct(table(rows(2500)), 0)).toBe(2500);
	});

	it("take the commas out of numbers, but not out of anything else", () => {
		expect(["1,000", "-12,345.5", "1,000,000"].map(plainNumber)).toEqual([
			"1000",
			"-12345.5",
			"1000000",
		]);
		for (const typed of ["1,5", "1,00", "10,2000", "1000,200", "", "-"]) {
			expect(plainNumber(typed)).toBe(typed);
		}
	});

	it("puts filters into words", () => {
		const [nation, people] = describeColumns(PLACES);
		const say = (filter: string, column = people): string | undefined =>
			column && describeFilter(column, filter).join("");
		expect(say("=Wales\n", nation)).toBe("nation: Wales, (empty)");
		expect(say("wal", nation)).toBe("nation contains “wal”");
		expect(say("!wal", nation)).toBe("nation doesn’t contain “wal”");
		expect(say("!5,9")).toBe("people: not 5 to 9");
		expect([say("5,"), say(",5"), say("5,5"), say("5,9")]).toEqual([
			"people: from 5",
			"people: up to 5",
			"people: 5",
			"people: 5 to 9",
		]);
	});
});

describe("charts", () => {
	it("draws a bar for each value, and counts the rows shown", () => {
		const [nation] = describeColumns(PLACES);
		const chart = nation && drawChart(PLACES, nation, 0);
		expect(chart && countShown(chart, [1])).toEqual([
			{ from: "England", all: 2, shown: 1 },
			{ from: "Wales", all: 1, shown: 0 },
			{ from: "", all: 1, shown: 0 },
		]);
	});

	it("splits a wide range into bars that count every row once", () => {
		const data = table(`n\n${Array.from({ length: 1001 }, (_, index) => index).join("\n")}`);
		const [column] = describeColumns(data);
		const chart = column && drawChart(data, column, 0);
		expect(chart?.all).toHaveLength(24);
		expect(chart?.all.reduce((sum, count) => sum + count, 0)).toBe(1001);
		expect(chart?.labels.at(-1)?.to).toBeCloseTo(1000);
	});

	it("finds exactly the rows a bar counts when filtering by it", () => {
		const decimals = Array.from({ length: 500 }, (_, index) => ((index * 37) % 101) / 10);
		const days = Array.from({ length: 90 }, (_, index) =>
			new Date(Date.UTC(2024, 0, 1 + index * 3)).toISOString().slice(0, 10),
		);
		const times = days.map((day, index) => `${day}T${String(index % 24).padStart(2, "0")}:30:00Z`);
		const years = Array.from({ length: 60 }, (_, index) => 2000 + (index % 20));
		for (const values of [decimals, days, times, years, ["b", "a", "b", ""]]) {
			const data = table(`n,m\n${values.map((value) => `${String(value)},1`).join("\n")}`);
			const columns = describeColumns(data);
			const [column] = columns;
			const chart = column && drawChart(data, column, 0);
			const bars = chart ? countShown(chart, []) : [];
			expect(bars.length).toBeGreaterThan(2);
			for (const bar of bars.filter(({ all }) => all > 0)) {
				const filters = { n: barFilter(bar, column?.type ?? "text") };
				expect(arrange(data, columns, { filters })).toHaveLength(bar.all);
			}
		}
	});

	it("draws nothing for text with many values", () => {
		const data = table(`n\n${"abcdefghijklmnop".split("").join("\n")}`);
		const [column] = describeColumns(data);
		expect(column && drawChart(data, column, 0)).toBeUndefined();
	});

	it("summarises only the rows shown", () => {
		const [nation, people] = describeColumns(PLACES);
		expect(nation && summarise(PLACES, nation, 0, [0, 1, 2, 3])).toMatchObject({
			filled: 3,
			empty: 1,
			distinct: 2,
			common: [
				{ value: "England", count: 2 },
				{ value: "Wales", count: 1 },
			],
		});
		expect(people && summarise(PLACES, people, 1, [0, 1, 2])).toMatchObject({
			range: { min: 10, max: 30, mean: 20, median: 20 },
			total: 60,
		});
		expect(people && summarise(PLACES, people, 1, [0, 1]).total).not.toBe(60);
	});

	it("adds up only numbers that are amounts", () => {
		const data = table(
			"day,year,cost,change\n2024-01-01,2023,1.5,0.1\n2024-01-02,2024,,0.2\n2024-01-03,2025,2,-0.3",
		);
		const totals = describeColumns(data).map(
			(column, index) => summarise(data, column, index, [0, 1, 2]).total,
		);
		// Added as they are, the last three come to 0.00000000000000003 or so.
		expect(totals).toEqual([undefined, undefined, 3.5, 0]);
	});

	it("gives no total when no row shown has a value", () => {
		const [, people] = describeColumns(PLACES);
		expect(people && summarise(PLACES, people, 1, []).total).toBeUndefined();
	});

	it("tells amounts from other numbers by the column's name", () => {
		for (const name of [
			"Year",
			"birth_year",
			"yearFounded",
			"id",
			"userId",
			"user ID",
			"lat",
			"location.lng",
			"latitude_deg",
			"Longitude",
			"zip",
			"country-code",
		]) {
			expect(isWorthAdding(name), name).toBe(false);
		}
		for (const name of [
			"lines_added",
			"people",
			"Year 1",
			"yearly_cost",
			"paid",
			"flat",
			"id_count",
			"long_jumps",
			"платежи",
			"",
		]) {
			expect(isWorthAdding(name), name).toBe(true);
		}
	});
});

describe("shares", () => {
	it("rounds without calling some none, or most all", () => {
		expect(formatShare(2895, 3416)).toBe("85%");
		expect(formatShare(116, 3532)).toBe("3%");
		expect(formatShare(4, 1000)).toBe("0.4%");
		expect(formatShare(96, 10_000)).toBe("1%");
		expect(formatShare(1, 100_000)).toBe("<0.1%");
		expect(formatShare(999, 1000)).toBe(">99%");
		expect(formatShare(5, 5)).toBe("100%");
		expect(formatShare(0, 0)).toBe("0%");
	});
});

describe("downloads", () => {
	const columns = describeColumns(PLACES);
	const shown = [
		{ cells: ['a "b", c', "1,000"] },
		{ cells: ["", "5"], change: { kind: "added" as const } },
	];

	it("writes CSV that reads back the same", async () => {
		const text = await exportRows("csv", columns, shown, false).text();
		expect(text).toBe('nation,people\r\n"a ""b"", c","1,000"\r\n,5\r\n');
		expect(table(text).rows).toEqual([
			['a "b", c', "1,000"],
			["", "5"],
		]);
	});

	it("writes JSON with numbers as numbers", async () => {
		const text = await exportRows("json", columns, shown, true).text();
		expect(JSON.parse(text)).toEqual([
			{ Change: "same", nation: 'a "b", c', people: 1000 },
			{ Change: "added", nation: null, people: 5 },
		]);
	});

	it("says how each row changed, even in a file with a Change column", async () => {
		const own = describeColumns(table("Change\nmine"));
		const rows = [{ cells: ["mine"], change: { kind: "added" as const } }];
		const json = await exportRows("json", own, rows, true).text();
		expect(JSON.parse(json)).toEqual([{ "Change (2)": "added", Change: "mine" }]);
		expect(await exportRows("csv", own, rows, true).text()).toBe(
			"Change (2),Change\r\nadded,mine\r\n",
		);
	});

	it("joins its pieces properly", async () => {
		const many = Array.from({ length: 12_001 }, (_, index) => ({ cells: ["x", index] }));
		const csv = await exportRows("csv", columns, many, false).text();
		expect(csv.split("\r\n")).toHaveLength(12_003);
		expect(JSON.parse(await exportRows("json", columns, many, false).text())).toHaveLength(12_001);
		expect(JSON.parse(await exportRows("json", columns, [], false).text())).toEqual([]);
	});
});

describe("TopoJSON", () => {
	it("shows each layer's shapes without their outlines", () => {
		const layer = {
			type: "GeometryCollection",
			geometries: [{ type: "Polygon", id: "W", properties: { name: "Wales" }, arcs: [[1, 2]] }],
		};
		const text = JSON.stringify({ type: "Topology", objects: { nations: layer }, arcs: [] });
		expect(readTables(text, "json")).toEqual([
			{
				name: "nations",
				columns: ["type", "id", "properties.name"],
				rows: [["Polygon", "W", "Wales"]],
			},
		]);
	});
});
