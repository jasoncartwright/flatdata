import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { describeColumns } from "../src/data/columns.ts";
import { findPlaces } from "../src/data/places.ts";
import { readFile } from "../src/data/read.ts";
import type { DataFormat } from "../src/data/format.ts";
import type { Cell, Table } from "../src/data/tables.ts";
import brotli from "./files/brotli.parquet?inline";
import gzip from "./files/gzip.parquet?inline";
import long from "./files/long.parquet?inline";
import lz4 from "./files/lz4.parquet?inline";
import media from "./files/media.parquet?inline";
import types from "./files/types.parquet?inline";
import zstd from "./files/zstd.parquet?inline";

/** What the made-up site holds, and what was asked of it. */
let bytes = new Uint8Array();
let sendsParts = true;
const asked: Array<string> = [];

beforeEach(() => {
	asked.length = 0;
	sendsParts = true;
	vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
		const range = new Headers(init.headers).get("range") ?? "";
		const { method = "GET" } = init;
		asked.push(`${method} ${range}`.trim());
		if (method === "HEAD") {
			const headers = { "content-length": String(bytes.length) };
			return await Promise.resolve(new Response(null, { headers }));
		}
		const [, start, end] = /^bytes=(\d+)-(\d+)$/u.exec(range) ?? [];
		return sendsParts && start !== undefined
			? new Response(bytes.slice(Number(start), Number(end) + 1), { status: 206 })
			: new Response(bytes);
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function decode(file: string): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(atob(file.slice(file.indexOf(",") + 1)), (letter) => letter.charCodeAt(0));
}

async function read(
	file: string,
	format: DataFormat | undefined = "parquet",
	needsAll = false,
): Promise<Table> {
	bytes = decode(file);
	const { tables } = await readFile([{ url: "https://x.org/y" }], { format }, undefined, needsAll);
	const [table = { columns: [], rows: [] }] = tables;
	return table;
}

function valuesIn({ columns, rows }: Table, name: string): Array<Cell | undefined> {
	return rows.map((row) => row[columns.indexOf(name)]);
}

describe("Parquet values", () => {
	it.each([
		["id", "number", [1, 2, 3]],
		["big", "text", ["9007199254740993", -5, null]],
		["ubig", "text", ["18446744073709551615", 1, null]],
		["name", "text", ["Bath", "Leeds", null]],
		["price", "number", [0.1, 2.5, null]],
		["day", "date", ["2024-01-02", "1969-12-31", null]],
		["at", "date", ["2024-01-02 03:04:05.123456", "1960-01-01 00:00:00", null]],
		["at_utc", "date", ["2024-01-02 03:04:05Z", "1960-01-01 00:00:00.5Z", null]],
		["ns", "date", ["2024-01-02 03:04:05.123456789", "1970-01-01 00:00:00", null]],
		["time", "text", ["09:30:00", "23:59:59.25", null]],
		["money", "number", [12.5, -0.05, null]],
		["huge", "text", ["12345678901234567890.12", 1, null]],
		["ok", "text", [true, false, null]],
		["tags", "text", ['["a","b"]', "[]", null]],
		["place.town", "text", ["Bath", "Leeds", null]],
		["place.at.lat", "number", [51.38, null, null]],
		["scores", "text", ['{"x":1}', "{}", null]],
		["moments", "text", ['["2024-01-02 00:00:00"]', "[]", null]],
		["raw", "text", ["0x00ff01", "text", null]],
	])("reads %s as a %s", async (name, type, values) => {
		const table = await read(types);
		expect(valuesIn(table, name)).toEqual(values);
		expect(describeColumns(table).find((column) => column.name === name)?.type).toBe(type);
	});

	it.each([
		["gzip", gzip],
		["brotli", brotli],
		["zstd", zstd],
		["lz4", lz4],
	])("decompresses %s", async (_, file) => {
		const table = await read(file);
		expect(table.rows).toHaveLength(200);
		expect(table.rows.at(-1)).toEqual([199, "Leeds"]);
	});

	it("finds shapes, and leaves out pictures", async () => {
		const table = await read(media);
		expect(table.columns).toEqual(["geometry", "image.path"]);
		expect(table.leftOut).toEqual(["image.bytes", "scan"]);
		expect(findPlaces(table)?.read(table.rows[0] ?? [])).toEqual({
			type: "Point",
			coordinates: [-2.36, 51.38],
		});
	});
});

describe("Parquet downloads", () => {
	it("reads the start of a long file, and says how much there is", async () => {
		const table = await read(long);
		expect(table.rows).toHaveLength(400_000);
		expect(table.totalRows).toBe(1_000_000);
	});

	it("won't compare part of a file", async () => {
		await expect(read(long, "parquet", true)).rejects.toMatchObject({
			code: "too_large_to_compare",
		});
	});

	it("only asks for a small file once", async () => {
		await read(gzip);
		expect(asked).toEqual(["HEAD bytes=0-", `GET bytes=0-${String(bytes.length - 1)}`]);
	});

	it("downloads all of it from sites that can't send part", async () => {
		sendsParts = false;
		expect((await read(gzip)).rows).toHaveLength(200);
		expect(asked.at(-1)).toBe("GET");
	});

	it("knows one without its extension", async () => {
		bytes = decode(gzip);
		const { tables } = await readFile([{ url: "https://x.org/y" }]);
		expect(tables[0]?.columns).toEqual(["n", "town"]);
	});

	it("knows what else it might get", async () => {
		const pointer = btoa("version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 9\n");
		await expect(read(pointer)).rejects.toMatchObject({ code: "stored_elsewhere" });
		await expect(read(btoa("<!doctype html><p>Hello"))).rejects.toMatchObject({ code: "web_page" });
		await expect(read(btoa("a,b\n1,2\n"))).rejects.toMatchObject({ code: "unreadable" });
	});
});
