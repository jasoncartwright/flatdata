import { afterEach, describe, expect, it, vi } from "vitest";

import { readFile } from "../src/data/read.ts";
import { findLocal, hideQuery, isLocal, keepFile, readAddress } from "../src/sources/local.ts";
import zstd from "./files/zstd.parquet?inline";

const SITE = "https://flatdata.app";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("addresses of files from the visitor's computer", () => {
	it("don't give the file's name", () => {
		const address = keepFile(new File(["a\n1"], "secret plans.csv"));
		expect(address).toMatch(/^\/your_file\/[\da-f]{8}$/u);
		expect(findLocal(address)).toMatchObject({ path: "secret plans.csv", address });
	});

	it("are different for each file, unless one takes the place of another", () => {
		const first = keepFile(new File([], "a.csv"));
		const second = keepFile(new File([], "b.csv"));
		expect(second).not.toBe(first);
		expect(keepFile(new File([], "c.csv"), first)).toBe(first);
		expect(findLocal(first)).toMatchObject({ path: "c.csv" });
	});

	it("are known from the rest", () => {
		expect(findLocal("/your_file/0")).toBe("forgotten");
		expect(findLocal("/your_files/x.csv")).toBeUndefined();
		expect(isLocal("/github.com/your_file/x.csv")).toBe(false);
	});

	it.each(["", "?sort=a,asc", "?q=%23+a%3F#L19-open", "#L19"])(
		"never send what is looked for: %s",
		(end) => {
			const address = `/your_file/1${end}`;
			const url = new URL(hideQuery(address), SITE);
			expect(url.search).toBe("");
			expect(readAddress(url.href).href).toBe(SITE + address);
		},
	);

	it("leave other addresses alone", () => {
		const address = "/example.com/x.csv?sort=a,asc#L19";
		expect(hideQuery(address)).toBe(address);
		expect(readAddress(SITE + address).href).toBe(SITE + address);
	});
});

function forbidFetch(): ReturnType<typeof vi.fn> {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
	return fetch;
}

describe("reading files from the visitor's computer", () => {
	it("asks no site for anything", async () => {
		const fetch = forbidFetch();
		const { bytes, tables } = await readFile(new File(["a,b\n1,2"], "x.csv"), { format: "csv" });
		expect(bytes).toBe(7);
		expect(tables[0]).toMatchObject({ columns: ["a", "b"], rows: [["1", "2"]] });
		expect(fetch).not.toHaveBeenCalled();
	});

	it("reads Parquet files in parts", async () => {
		const fetch = forbidFetch();
		const data = Uint8Array.from(atob(zstd.slice(zstd.indexOf(",") + 1)), (letter) =>
			letter.charCodeAt(0),
		);
		const file = new File([data], "x.parquet");
		const whole = vi.spyOn(file, "arrayBuffer");
		const { tables } = await readFile(file, { format: "parquet" });
		expect(tables[0]?.rows).toHaveLength(200);
		expect(whole).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
	});

	it("says when the file is too big, or can't be read any more", async () => {
		const big = new File([], "x.csv");
		Object.defineProperty(big, "size", { value: 101 * 1024 * 1024 });
		await expect(readFile(big, { format: "csv" })).rejects.toMatchObject({ code: "too_large" });

		const moved = new File(["a"], "x.csv");
		vi.spyOn(moved, "arrayBuffer").mockRejectedValue(new Error("NotReadableError"));
		await expect(readFile(moved, { format: "csv" })).rejects.toMatchObject({ code: "gone" });
	});

	it("doesn't show a picture or the like as a table", async () => {
		const picture = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13])], "x.png");
		await expect(readFile(picture)).rejects.toMatchObject({ code: "unreadable" });
	});
});
