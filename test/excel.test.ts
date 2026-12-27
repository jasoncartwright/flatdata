import { afterEach, describe, expect, it, vi } from "vitest";

import { formatOf } from "../src/data/format.ts";
import type { DataFormat } from "../src/data/format.ts";
import { readFile } from "../src/data/read.ts";
import type { Cell, Table } from "../src/data/tables.ts";
import { openZip } from "../src/data/zip.ts";
import { formatFor, parseView, viewQuery } from "../src/view.ts";

type Bytes = Uint8Array<ArrayBuffer>;
type Value = string | number | boolean | null;

const encoder = new TextEncoder();

function numbers(...parts: Array<[value: number, size: 2 | 4]>): Bytes {
	return Uint8Array.from(
		parts.flatMap(([value, size]) =>
			Array.from({ length: size }, (_, index) => Math.floor(value / 256 ** index) % 256),
		),
	);
}

function join(parts: Array<Bytes>): Bytes {
	return Uint8Array.from(parts.flatMap((part) => [...part]));
}

/** Makes a zip file, squashing every other file in it. */
async function zip(files: Record<string, string>): Promise<Bytes> {
	const bodies: Array<Bytes> = [];
	const entries: Array<Bytes> = [];
	let at = 0;
	for (const [index, [name, text]] of Object.entries(files).entries()) {
		const isSquashed = index % 2 === 0;
		const stream = new Blob([text]).stream();
		const body = isSquashed ? stream.pipeThrough(new CompressionStream("deflate-raw")) : stream;
		// Each file has to be squashed to know where the next one starts.
		const data = new Uint8Array(await new Response(body).arrayBuffer());
		const title = encoder.encode(name);
		const details = numbers(
			[isSquashed ? 8 : 0, 2],
			[0, 4],
			[0, 4],
			[data.length, 4],
			[text.length, 4],
			[title.length, 2],
			[0, 2],
		);
		const local = join([numbers([0x04_03_4b_50, 4], [20, 2], [0, 2]), details, title, data]);
		const place = numbers([0, 2], [0, 2], [0, 2], [0, 4], [at, 4]);
		const start = numbers([0x02_01_4b_50, 4], [20, 2], [20, 2], [0, 2]);
		entries.push(join([start, details, place, title]));
		bodies.push(local);
		at += local.length;
	}
	const list = join(entries);
	const { length } = entries;
	const end = numbers([0x06_05_4b_50, 4], [0, 4], [length, 2], [length, 2], [list.length, 4]);
	return join([...bodies, list, end, numbers([at, 4], [0, 2])]);
}

interface FakeSheet {
	rows?: Array<Array<Value>>;
	merges?: Array<string>;
	xml?: string;
	state?: string;
}

function cellXml(value: Value): string {
	if (value === null) {
		return "<c/>";
	}
	if (typeof value === "string") {
		return `<c t="inlineStr"><is><t>${value}</t></is></c>`;
	}
	return typeof value === "boolean"
		? `<c t="b"><v>${value ? 1 : 0}</v></c>`
		: `<c><v>${value}</v></c>`;
}

function sheetXml({ rows = [], merges = [], xml }: FakeSheet): string {
	const cells = rows.map((row) => `<row>${row.map(cellXml).join("")}</row>`).join("");
	const joined = merges.map((reference) => `<mergeCell ref="${reference}"/>`).join("");
	return `<worksheet><sheetData>${xml ?? cells}</sheetData><mergeCells>${joined}</mergeCells></worksheet>`;
}

async function workbook(sheets: Record<string, FakeSheet>, properties = ""): Promise<Bytes> {
	const listed = Object.entries(sheets);
	const names = listed.map(
		([name, { state = "visible" }], index) =>
			`<sheet name="${name}" sheetId="${index}" state="${state}" r:id="r${index}"/>`,
	);
	const links = listed.map(
		(_, index) =>
			`<Relationship Id="r${index}" Type="x/worksheet" Target="worksheets/s${index}.xml"/>`,
	);
	return await zip({
		"_rels/.rels": '<Relationship Id="a" Type="x/officeDocument" Target="xl/workbook.xml"/>',
		"xl/workbook.xml": `<workbook>${properties}<sheets>${names.join("")}</sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `${links.join("")}<Relationship Id="s" Type="x/sharedStrings" Target="/xl/sharedStrings.xml"/><Relationship Id="t" Type="x/styles" Target="styles.xml"/>`,
		"xl/sharedStrings.xml":
			"<sst><si><t>Fish &amp; chips</t></si><si/><si><r><t>two </t></r><r><t>parts</t></r><rPh><t>said</t></rPh></si></sst>",
		"xl/styles.xml":
			'<styleSheet><numFmts><numFmt numFmtId="170" formatCode="dd mmm&quot;x&quot;"/><numFmt numFmtId="171" formatCode="[h]:mm"/><numFmt numFmtId="172" formatCode="#,##0 &quot;days&quot;;[Red]0"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="172"/></cellXfs></styleSheet>',
		...Object.fromEntries(
			listed.map(([, sheet], index) => [`xl/worksheets/s${index}.xml`, sheetXml(sheet)]),
		),
	});
}

async function read(bytes: Bytes, format: DataFormat | undefined = "xlsx"): Promise<Array<Table>> {
	vi.stubGlobal("fetch", async () => await Promise.resolve(new Response(bytes)));
	const { tables } = await readFile([{ url: "https://x.org/y" }], format);
	return tables;
}

async function readOne(sheet: FakeSheet, format?: DataFormat, properties?: string): Promise<Table> {
	const [table = { columns: [], rows: [] }] = await read(
		await workbook({ Data: sheet }, properties),
		format,
	);
	return table;
}

const PLAIN = [
	["Name", "Band", "Homes"],
	["Leeds", "A", 10],
	["York", "B", 20],
	["Hull", "A", 30],
];

afterEach(() => {
	vi.unstubAllGlobals();
});

async function cells(xml: string, properties?: string): Promise<Array<Cell> | undefined> {
	const { rows } = await readOne({ xml: `<row r="1">${xml}</row>` }, "xlsx-whole", properties);
	return rows[0];
}

describe("Excel cells", () => {
	it("reads every kind of value", async () => {
		expect(
			await cells(
				'<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>2</v></c><c r="C1" t="b"><v>1</v></c><c r="D1"><v>0.30000000000000004</v></c><c r="E1" t="str"><f>A1</f><v>a&#10;b_x0041_</v></c><c r="F1" t="e"><v>#N/A</v></c>',
			),
		).toEqual(["Fish & chips", "two parts", true, 0.3, "a\nbA", "#N/A"]);
	});

	it("goes by where cells say they are, or else by their order", async () => {
		expect(await cells('<c r="B1"><v>1</v></c><c><v>2</v></c><c r="AA1"><v>3</v></c>')).toEqual([
			null,
			1,
			2,
			...Array.from({ length: 23 }, () => null),
			3,
		]);
	});

	it("tells dates and times from numbers", async () => {
		const xml =
			'<c s="1"><v>45292</v></c><c s="2"><v>45292.75</v></c><c s="1"><v>1</v></c><c s="1"><v>0.5</v></c><c s="3"><v>1.5</v></c><c s="4"><v>45292</v></c>';
		expect(await cells(xml)).toEqual([
			"2024-01-01",
			"2024-01-01 18:00:00",
			"1900-01-01",
			"12:00:00",
			"36:00:00",
			45_292,
		]);
		const mac = await cells('<c s="1"><v>43830</v></c>', '<workbookPr date1904="1"/>');
		expect(mac).toEqual(["2024-01-01"]);
	});
});

describe("Excel sheets", () => {
	it("uses the first row as headings when that is what it is", async () => {
		expect(await readOne({ rows: PLAIN })).toEqual({
			name: "Data",
			columns: PLAIN[0],
			rows: PLAIN.slice(1),
			sheet: { shows: "table", notes: [], isAside: false },
		});
	});

	it("finds a table under a title, and keeps its notes", async () => {
		const table = await readOne({
			rows: [["Homes by band"], [], ["In thousands"], ...PLAIN, [], ["Source: the council"]],
			merges: ["A1:C1"],
		});
		expect(table).toMatchObject({ columns: PLAIN[0], rows: PLAIN.slice(1) });
		expect(table.sheet?.notes).toEqual(["Homes by band", "In thousands", "Source: the council"]);
	});

	it("joins headings that take two rows", async () => {
		const merged = await readOne({
			rows: [
				["Town", "Homes", null],
				[null, "Old", "New"],
				["Leeds", 1, 2],
				["York", 3, 4],
			],
			merges: ["A1:A2", "B1:C1"],
		});
		expect(merged.columns).toEqual(["Town", "Homes: Old", "Homes: New"]);
		expect(merged.rows).toHaveLength(2);
		const quarters = await readOne({
			rows: [
				["Lending"],
				[null, 2024, null, null, null, 2025],
				[null, "Q1", "Q2", "Q3", "Q4", "Q1", "Q2", "Q3", "Q4"],
				["Banks", 1, 2, 3, 4, 5, 6, 7, 8],
				["Others", 1, 2, 3, 4, 5, 6, 7, 8],
			],
		});
		expect(quarters.columns.slice(0, 7)).toEqual([
			"Column 1",
			"2024: Q1",
			"2024: Q2",
			"2024: Q3",
			"2024: Q4",
			"2025: Q1",
			"2025: Q2",
		]);
		expect(quarters.sheet?.notes).toEqual(["Lending"]);
	});

	it("repeats a value that is merged down over several rows", async () => {
		const { rows } = await readOne({
			rows: [
				["Region", "Town"],
				["North", "Leeds"],
				[null, "York"],
				["South", "Bath"],
			],
			merges: ["A2:A3"],
		});
		expect(rows).toEqual([
			["North", "Leeds"],
			["North", "York"],
			["South", "Bath"],
		]);
	});

	it("takes ages as headings, but not rows of data", async () => {
		const ages = Array.from({ length: 20 }, (_, age) => age);
		const people = ages.map((age) => age * 7);
		const { columns } = await readOne({
			rows: [
				["Area", ...ages],
				["Leeds", ...people],
				["York", ...people],
			],
		});
		expect(columns.slice(0, 3)).toEqual(["Area", "0", "1"]);
		const data = await readOne({
			rows: [
				[5, 9, 2],
				[3, 3, 8],
				[7, 1, 4],
			],
		});
		expect(data).toMatchObject({ columns: ["A", "B", "C"], sheet: { shows: "no_table" } });
		expect(data.rows).toHaveLength(3);
	});

	it("opens on the first table, with the cover and notes last", async () => {
		const file = await workbook({
			Cover: { rows: [["Homes"], ["Published in May"]] },
			Notes: {
				rows: [
					["Note", "Meaning", "More"],
					["1", "a", "b"],
					["2", "c", "d"],
					["3", "e", "f"],
				],
			},
			Secret: { rows: PLAIN, state: "hidden" },
			Empty: {},
			"Table 1": { rows: PLAIN },
			"Table 2": { rows: PLAIN },
		});
		const tables = await read(file);
		expect(tables.map(({ name, sheet }) => [name, sheet?.isAside])).toEqual([
			["Table 1", false],
			["Table 2", false],
			["Cover", true],
			["Notes", true],
		]);
		const [only] = await read(await workbook({ Cover: { rows: [["Homes"], ["In May"]] } }));
		expect(only?.sheet).toEqual({ shows: "no_table", notes: [], isAside: false });
	});

	it("shows the whole sheet when asked", async () => {
		const rows = [["Homes by band"], [], ...PLAIN];
		expect(await readOne({ rows }, "xlsx-whole")).toMatchObject({
			columns: ["A", "B", "C"],
			rows,
			sheet: { shows: "whole" },
		});
	});
});

describe("Excel files", () => {
	it("knows them by name, or by what is in them", async () => {
		expect(formatOf("a/b.XLSX")).toBe("xlsx");
		expect(formatOf("b.xlsm")).toBe("xlsx");
		vi.stubGlobal("fetch", async () => new Response(await workbook({ Data: { rows: PLAIN } })));
		const { tables } = await readFile([{ url: "https://x.org/export" }]);
		expect(tables[0]?.columns).toEqual(PLAIN[0]);
	});

	it("says when they can't be opened", async () => {
		const old = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1]);
		await expect(read(old)).rejects.toMatchObject({ code: "old_excel" });
		await expect(read(await zip({ "a.txt": "hello" }))).rejects.toMatchObject({
			code: "unreadable",
		});
		await expect(read(encoder.encode("a,b"))).rejects.toMatchObject({ code: "unreadable" });
		await expect(read(encoder.encode("<html>"))).rejects.toMatchObject({ code: "web_page" });
	});

	it("stops when there is too much to unzip", async () => {
		const file = await zip({ "a.txt": "a".repeat(5000), "b.txt": "b".repeat(5000) });
		const { read: readPart, unzippedBytes } = openZip(file.buffer, 8000);
		await expect(readPart("A.txt")).resolves.toHaveLength(5000);
		expect(unzippedBytes()).toBe(5000);
		await expect(readPart("missing")).resolves.toBeUndefined();
		await expect(readPart("b.txt")).rejects.toMatchObject({ code: "too_large" });
	});

	it("keeps the whole sheet in the link", () => {
		const view = parseView("?tab=Data&wholeSheet=true");
		expect(view.isWholeSheet).toBe(true);
		expect(viewQuery(view)).toBe("?tab=Data&wholeSheet=true");
		expect(formatFor("xlsx", view)).toBe("xlsx-whole");
		expect(formatFor(undefined, view)).toBe("xlsx-whole");
		expect(formatFor("csv", view)).toBe("csv");
		expect(formatFor("xlsx", parseView(""))).toBe("xlsx");
	});
});
