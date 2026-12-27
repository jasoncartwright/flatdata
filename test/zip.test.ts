import { describe, expect, it } from "vitest";

import { dataFilesIn, formatOf, isDataFile } from "../src/data/format.ts";
import type { Reading } from "../src/data/protocol.ts";
import { readFile } from "../src/data/read.ts";
import { parseView, readingFor, viewQuery } from "../src/view.ts";
import { zip } from "./make-zip.ts";
import type { Bytes } from "./make-zip.ts";

const YEARS = {
	"readme.txt": "About this data",
	"data/2024.csv": "town,homes\nLeeds,1",
	"data/2025.csv": "town,homes\nLeeds,2\nYork,3",
	"__MACOSX/data/._2025.csv": "junk",
};

async function read(
	bytes: Bytes,
	reading: Reading = { format: "zip" },
): ReturnType<typeof readFile> {
	return await readFile(new File([bytes], "x.zip"), reading);
}

function namesOf(files: Array<string>): Array<string> {
	return dataFilesIn(files.map((name) => ({ name }))).map(({ name }) => name);
}

/** In DOS, é is 130. */
function encodeDos(name: string): Bytes {
	return Uint8Array.from(name, (letter) => (letter === "é" ? 130 : (letter.codePointAt(0) ?? 0)));
}

describe("zip files", () => {
	it("are known by name, but kept out of lists of data files", () => {
		expect(formatOf("a/b.ZIP")).toBe("zip");
		expect(isDataFile("a/b.zip")).toBe(false);
	});

	it("open straight away when they hold one data file", async () => {
		const bytes = await zip({ "readme.txt": "Hello", "a/x.csv": "a,b\n1,2" });
		for (const reading of [{ format: "zip" }, {}] as const) {
			const { tables, zip: contents } = await read(bytes, reading);
			expect(tables).toEqual([{ columns: ["a", "b"], rows: [["1", "2"]] }]);
			expect(contents?.name).toBe("a/x.csv");
		}
	});

	it("ask which file to open when they hold several", async () => {
		const bytes = await zip(YEARS);
		const files = [
			{ name: "data/2024.csv", size: 18 },
			{ name: "data/2025.csv", size: 25 },
		];
		await expect(read(bytes)).rejects.toMatchObject({ code: "several_files", zip: { files } });
		const { tables, unzippedBytes } = await read(bytes, { zipFile: "data/2025.csv" });
		expect(tables[0]?.rows).toHaveLength(2);
		expect(unzippedBytes).toBe(25);
		await expect(read(bytes, { zipFile: "data/2026.csv" })).rejects.toMatchObject({
			code: "several_files",
		});
	});

	it("can hold any other kind of file", async () => {
		const sheet = "<worksheet><row><c><v>1</v></c><c><v>2</v></c></row></worksheet>";
		const book = await zip({
			"xl/workbook.xml": '<workbook><sheet name="Data" r:id="a"/></workbook>',
			"xl/_rels/workbook.xml.rels": '<Relationship Id="a" Type="x/sheet" Target="s.xml"/>',
			"xl/s.xml": sheet,
		});
		expect((await read(book, {})).tables[0]?.name).toBe("Data");
		const { tables } = await read(await zip({ "x.jsonl": '{"a":1}\n{"a":2}' }));
		expect(tables[0]?.rows).toEqual([[1], [2]]);
	});

	it("only offer text files when there is no other data", () => {
		expect(namesOf(["stops.txt", "routes.txt", "README.txt", "img/a.png"])).toEqual([
			"stops.txt",
			"routes.txt",
		]);
		expect(namesOf(["notes.txt", "x.csv", "x.zip", "package.json"])).toEqual(["x.csv"]);
	});

	it("say so when there is nothing to open", async () => {
		await expect(read(await zip({ "a.png": "x" }))).rejects.toMatchObject({
			code: "nothing_in_zip",
		});
		await expect(read(await zip({ "a.csv": "a\n1" }, { flags: 1 }))).rejects.toMatchObject({
			code: "locked",
		});
		const whole = await zip({ "a.csv": "a\n1" });
		await expect(read(whole.slice(0, -30))).rejects.toMatchObject({
			code: "unreadable",
			message: "The file is damaged or incomplete.",
		});
		await expect(read(new TextEncoder().encode("<html>"))).rejects.toMatchObject({
			code: "web_page",
		});
	});

	it("open when they are written as if they were huge", async () => {
		const bytes = await zip({ "a.csv": "a\n1", "b.csv": "a\n2" }, { isBig: true });
		expect((await read(bytes, { zipFile: "b.csv" })).tables[0]?.rows).toEqual([["2"]]);
	});

	it("can have names from before UTF-8, or with backslashes", async () => {
		const bytes = await zip({ "a\\café.csv": "a\n1" }, { encode: encodeDos });
		expect((await read(bytes)).zip?.name).toBe("a/café.csv");
	});

	it("keep the file in the link", () => {
		const view = parseView("?zipFile=data%2F2025.csv&tab=x");
		expect(view.zipFile).toBe("data/2025.csv");
		expect(parseView(viewQuery(view))).toEqual(view);
		expect(readingFor("zip", view)).toEqual({ format: "zip", zipFile: "data/2025.csv" });
	});
});
