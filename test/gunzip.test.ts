import { afterEach, describe, expect, it, vi } from "vitest";

import { gunzip } from "../src/data/gunzip.ts";
import { readFile } from "../src/data/read.ts";
import type { DataFormat } from "../src/data/format.ts";

const MB = 1024 * 1024;

function join(...parts: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(parts.flatMap((part) => [...part]));
}

async function zip(data: string | Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
	const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function read(bytes: Uint8Array<ArrayBuffer>, format?: DataFormat) {
	vi.stubGlobal("fetch", async () => await Promise.resolve(new Response(bytes)));
	return await readFile([{ url: "https://x.org/y" }], { format });
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("gzipped files", () => {
	it("unzips them, whatever they're called", async () => {
		const zipped = await zip("a,b\n1,2\n");
		const tables = [{ columns: ["a", "b"], rows: [["1", "2"]] }];
		expect(await read(zipped, "csv")).toEqual({ bytes: zipped.length, unzippedBytes: 8, tables });
		expect(await read(zipped)).toMatchObject({ tables });
	});

	it("opens ones that the browser unzipped on the way", async () => {
		const { tables } = await read(new TextEncoder().encode('{"a":1}\n{"a":2}'), "jsonl");
		expect(tables).toEqual([{ columns: ["a"], rows: [[1], [2]] }]);
	});

	it("reads every part of a file made by joining several", async () => {
		const { tables } = await read(
			join(await zip("a\n1\n"), await zip("2\n"), await zip("")),
			"csv",
		);
		expect(tables[0]?.rows).toEqual([["1"], ["2"]]);
	});

	it("isn't fooled by bytes that look like the start of a part", async () => {
		const text = join(new Uint8Array([97, 0x1f, 0x8b, 0x08, 0, 98]));
		// Zipped without compression, so the bytes are in there as they are.
		const stored = Uint8Array.from(atob("H4sIAAAAAAAEAwEGAPn/YR+LCABi+R0tBwYAAAA="), (letter) =>
			letter.charCodeAt(0),
		);
		const zipped = join(stored, await zip("c"));
		const found = new Uint8Array(await gunzip(zipped.buffer, MB));
		expect(found).toEqual(join(text, new Uint8Array([99])));
	});

	it("says when they're damaged or too big", async () => {
		const zipped = await zip("a,b\n1,2\n");
		await expect(read(zipped.slice(0, -6), "csv")).rejects.toMatchObject({ code: "unreadable" });
		const big = await zip(new Uint8Array(MB + 1));
		await expect(gunzip(big.buffer, MB)).rejects.toMatchObject({ code: "too_large" });
	});
});
