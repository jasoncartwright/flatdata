import { describe, expect, it } from "vitest";

import { formatOf } from "../src/data/format.ts";
import type { Reading } from "../src/data/protocol.ts";
import { readFile } from "../src/data/read.ts";
import type { Cell, Table } from "../src/data/tables.ts";
import { zip } from "./make-zip.ts";
import type { Bytes } from "./make-zip.ts";

const MANIFEST = { "META-INF/manifest.xml": "<manifest:manifest/>" };

function text(value: string, attributes = ""): string {
	return `<table:table-cell office:value-type="string"${attributes}><text:p>${value}</text:p></table:table-cell>`;
}

function number(value: number): string {
	return `<table:table-cell office:value-type="float" office:value="${value}"><text:p>about ${value}</text:p></table:table-cell>`;
}

function cell(type: string, value: string): string {
	return `<table:table-cell office:value-type="${type}" ${value}><text:p>shown</text:p></table:table-cell>`;
}

function row(...cells: Array<string>): string {
	return `<table:table-row table:style-name="ro1">${cells.join("")}</table:table-row>`;
}

function sheet(name: string, xml: string, style = "shown"): string {
	return `<table:table table:name="${name}" table:style-name="${style}"><table:table-column/>${xml}</table:table>`;
}

const PLAIN = [
	row(text("Name"), text("Band"), text("Homes")),
	row(text("Leeds"), text("A"), number(10)),
	row(text("York"), text("B"), number(20)),
	row(text("Hull"), text("A"), number(30)),
].join("");

async function book(...sheets: Array<string>): Promise<Bytes> {
	return await zip({
		mimetype: "application/vnd.oasis.opendocument.spreadsheet",
		"content.xml": `<office:document-content><office:automatic-styles><style:style style:name="shown" style:family="table"><style:table-properties table:display="true"/></style:style><style:style style:name="gone" style:family="table"><style:table-properties table:display="false"/></style:style></office:automatic-styles><office:body><office:spreadsheet>${sheets.join("")}</office:spreadsheet></office:body></office:document-content>`,
		...MANIFEST,
	});
}

async function read(bytes: Bytes, reading: Reading = {}): Promise<Array<Table>> {
	const { tables } = await readFile(new File([bytes], "x.ods"), reading);
	return tables;
}

async function rowsOf(xml: string): Promise<Array<Array<Cell>> | undefined> {
	const [table] = await read(await book(sheet("Data", xml)), { isWholeSheet: true });
	return table?.rows;
}

describe("OpenDocument spreadsheets", () => {
	it("are known by name, or by what is in them", async () => {
		expect(formatOf("a/b.ODS")).toBe("spreadsheet");
		const bytes = await book(sheet("Data", PLAIN));
		for (const reading of [{}, { format: "spreadsheet" }, { format: "zip" }] as const) {
			expect(await read(bytes, reading)).toEqual([
				{
					name: "Data",
					columns: ["Name", "Band", "Homes"],
					rows: [
						["Leeds", "A", 10],
						["York", "B", 20],
						["Hull", "A", 30],
					],
					sheet: { shows: "table", notes: [], isAside: false },
				},
			]);
		}
	});

	it("have every kind of value", async () => {
		expect(
			await rowsOf(
				row(
					cell("percentage", 'office:value="0.05"'),
					cell("currency", 'office:currency="GBP" office:value="0.30000000000000004"'),
					cell("boolean", 'office:boolean-value="true"'),
					cell("date", 'office:date-value="2024-01-02"'),
					cell("date", 'office:date-value="2024-01-02T00:00:00"'),
					cell("date", 'office:date-value="2024-01-02T18:30:05.123"'),
					cell("time", 'office:time-value="PT36H05M07.4S"'),
				),
			),
		).toEqual([[0.05, 0.3, true, "2024-01-02", "2024-01-02", "2024-01-02 18:30:05", "36:05:07"]]);
	});

	it("have text without its styles, comments and drawings", async () => {
		expect(
			await rowsOf(
				row(
					text('Fish &amp; <text:span text:style-name="T1">chips</text:span><text:s/>x'),
					text('a<text:s text:c="3"/>b\n\t c<text:tab/>d</text:p><text:p>e<text:line-break/>f'),
					'<table:table-cell office:value-type="string"><office:annotation draw:style-name="g"><text:p>A comment</text:p></office:annotation><text:p text:style-name="P1"/><text:p>Real</text:p></table:table-cell>',
					'<table:table-cell><draw:frame draw:name="a/>b"><draw:image/><text:p>Logo</text:p></draw:frame></table:table-cell>',
					text("#N/A", ' office:string-value=""'),
				),
			),
		).toEqual([["Fish & chips x", "a   b c\td\ne\nf", "\nReal", null, "#N/A"]]);
	});

	it("repeat rows and cells, but not the empty ones at the end", async () => {
		const rows = await rowsOf(
			[
				row(
					'<table:table-cell table:number-columns-repeated="2"/>',
					text("x", ' table:number-columns-repeated="2"'),
					'<table:table-cell table:number-columns-repeated="16380"/>',
				),
				'<table:table-row table:number-rows-repeated="2"><table:table-cell/></table:table-row>',
				`<table:table-row table:number-rows-repeated="2">${number(1)}</table:table-row>`,
				'<table:table-row table:number-rows-repeated="1048571"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>',
			].join(""),
		);
		expect(rows).toEqual([[null, null, "x", "x"], [], [], [1], [1]]);
	});

	it("stop when a small file would fill the memory", async () => {
		const many = `<table:table-row table:number-rows-repeated="1000000">${text("x", ' table:number-columns-repeated="1000"')}</table:table-row>`;
		await expect(rowsOf(many)).rejects.toMatchObject({ code: "too_large" });
	});

	it("find a table under a title, with merged cells and other sheets", async () => {
		const covered = "<table:covered-table-cell/>";
		const tables = await read(
			await book(
				sheet("Cover", row(text("Homes"))),
				sheet("Secret", PLAIN, "gone"),
				sheet("'file:///x.ods'#Data", `<table:table-source/>${PLAIN}`),
				sheet(
					"A &gt; B",
					[
						row(text("Homes by town", ' table:number-columns-spanned="3"'), covered, covered),
						row(text("Region"), text("Town"), text("Homes")),
						row(text("North", ' table:number-rows-spanned="2"'), text("Leeds"), number(1)),
						row(covered, text("York"), number(2)),
						row(text("South"), text("Bath"), number(3)),
					].join(""),
				),
			),
		);
		expect(tables.map(({ name, sheet: info }) => [name, info?.isAside])).toEqual([
			["A > B", false],
			["Cover", true],
		]);
		expect(tables[0]).toMatchObject({
			columns: ["Region", "Town", "Homes"],
			rows: [
				["North", "Leeds", 1],
				["North", "York", 2],
				["South", "Bath", 3],
			],
			sheet: { notes: ["Homes by town"] },
		});
	});

	it("read a sheet too long for one pattern to match", async () => {
		const filler = "x".repeat(200);
		const xml = Array.from({ length: 60_000 }, (_, index) => row(text(filler), number(index)));
		expect(await rowsOf(xml.join(""))).toHaveLength(60_000);
	});

	it("say when they can't be opened", async () => {
		const locked = await zip({
			"META-INF/manifest.xml": "<manifest:encryption-data/>",
			"content.xml": "?",
		});
		await expect(read(locked)).rejects.toMatchObject({ code: "locked" });
		const letter = await zip({ "content.xml": "<office:text/>", ...MANIFEST });
		await expect(read(letter)).rejects.toMatchObject({
			code: "unreadable",
			message: "It's a zip file, but not a spreadsheet that can be read.",
		});
	});
});
