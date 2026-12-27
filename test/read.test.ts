import { afterEach, describe, expect, it, vi } from "vitest";

import { readFile } from "../src/data/read.ts";
import type { FileRequest } from "../src/data/protocol.ts";
import type { Table } from "../src/data/tables.ts";

const FILE = { url: "https://x.org/y.csv" };
const MB = 1024 * 1024;

/** Answers each address with what it is given, or not at all. */
function answer(responses: Record<string, () => Response>): Array<string> {
	const asked: Array<string> = [];
	vi.stubGlobal("fetch", async (url: string, { method = "GET" }: RequestInit) => {
		asked.push(`${method} ${url}`);
		const respond = responses[url];
		return await (respond ? Promise.resolve(respond()) : Promise.reject(new TypeError("Failed")));
	});
	return asked;
}

async function readBytes(bytes: Array<number>): Promise<Table | undefined> {
	answer({ [FILE.url]: () => new Response(new Uint8Array(bytes)) });
	const { tables } = await readFile([FILE], { format: "csv" });
	return tables[0];
}

const reply = (status: number) => (): Response => new Response("a\n1", { status });

async function readText(text: string, format?: "json"): ReturnType<typeof readFile> {
	answer({ [FILE.url]: () => new Response(text) });
	return await readFile([FILE], { format });
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("reading text", () => {
	const table = { columns: ["é"], rows: [["ü"]] };

	it.each([
		["plain UTF-8", [0xc3, 0xa9, 0x0a, 0xc3, 0xbc]],
		["UTF-8 with a mark at the start", [0xef, 0xbb, 0xbf, 0xc3, 0xa9, 0x0a, 0xc3, 0xbc]],
		["UTF-16, little end first", [0xff, 0xfe, 0xe9, 0, 0x0a, 0, 0xfc, 0]],
		["UTF-16, big end first", [0xfe, 0xff, 0, 0xe9, 0, 0x0a, 0, 0xfc]],
		["Windows-1252, from older spreadsheets", [0xe9, 0x0a, 0xfc]],
	])("works out that it is %s", async (_, bytes) => {
		expect(await readBytes(bytes)).toEqual(table);
	});

	it("opens a file with nothing in it", async () => {
		expect(await readBytes([])).toEqual({ columns: [], rows: [] });
	});

	it("goes by the content type when there is no other clue", async () => {
		const headers = { "content-type": "application/yaml" };
		answer({ [FILE.url]: () => new Response("a: 1\nb: 2", { headers }) });
		const { tables } = await readFile([FILE]);
		expect(tables[0]?.rows).toEqual([
			["a", 1],
			["b", 2],
		]);
	});
});

describe("downloading", () => {
	const second: FileRequest = {
		url: "https://api.x.org/y",
		headers: { Authorization: "Bearer x" },
	};

	it("tries the next place only when the file isn't at the first", async () => {
		const asked = answer({ [FILE.url]: reply(404), [second.url]: reply(200) });
		expect((await readFile([FILE, second], { format: "csv" })).tables[0]?.rows).toEqual([["1"]]);
		expect(asked).toEqual([`GET ${FILE.url}`, `GET ${second.url}`]);

		const refused = answer({ [FILE.url]: reply(403), [second.url]: reply(200) });
		await expect(readFile([FILE, second], { format: "csv" })).rejects.toMatchObject({
			code: "refused",
		});
		expect(refused).toHaveLength(1);
	});

	it.each([
		["not_found", 404, false],
		["refused", 401, false],
		["bad_token", 401, true],
		["refused", 429, false],
		["refused", 500, true],
	])("says %s for a %i", async (code, status, hasToken) => {
		const file = hasToken ? second : FILE;
		answer({ [file.url]: reply(status) });
		await expect(readFile([file], { format: "csv" })).rejects.toMatchObject({ code });
	});

	it("says when the site can't be reached or won't allow it", async () => {
		answer({});
		await expect(readFile([FILE], { format: "csv" })).rejects.toMatchObject({ code: "blocked" });
	});

	it("knows what isn't data, and says what is wrong with what is", async () => {
		await expect(readText(" <!DOCTYPE html><p>")).rejects.toMatchObject({ code: "web_page" });
		await expect(readText("version https://git-lfs.github.com/spec/v1\n")).rejects.toMatchObject({
			code: "stored_elsewhere",
		});
		const broken = readText('{"a": oops}', "json");
		await expect(broken).rejects.toMatchObject({ code: "unreadable" });
		await expect(broken).rejects.toThrow(/JSON/u);
	});

	it("stops as soon as a file turns out to be too big", async () => {
		let sent = 0;
		const endless = new ReadableStream({
			pull: (controller) => {
				sent += MB;
				controller.enqueue(new Uint8Array(MB));
			},
		});
		answer({ [FILE.url]: () => new Response(endless) });
		await expect(readFile([FILE], { format: "csv" })).rejects.toMatchObject({ code: "too_large" });
		expect(sent).toBeLessThan(110 * MB);

		const big = { headers: { "x-gitlab-size": String(101 * MB) } };
		answer({ [FILE.url]: () => new Response("a\n1", big) });
		await expect(readFile([FILE], { format: "csv" })).rejects.toMatchObject({ code: "too_large" });
	});

	it("reports how much has arrived, and asks how much there is if it takes a while", async () => {
		vi.useFakeTimers();
		let send: ReadableStreamDefaultController<Uint8Array> | undefined;
		const slow = new ReadableStream<Uint8Array>({
			start: (controller) => {
				send = controller;
			},
		});
		const asked: Array<string> = [];
		vi.stubGlobal("fetch", async (url: string, { method = "GET" }: RequestInit) => {
			asked.push(method);
			const isHead = method === "HEAD";
			const response = new Response(isHead ? null : slow, {
				headers: isHead ? { "content-length": "3" } : {},
			});
			Object.defineProperty(response, "url", { value: url });
			return await Promise.resolve(response);
		});
		const progress: Array<[number, number | undefined]> = [];
		const reading = readFile([FILE], { format: "csv" }, (bytes, total) => {
			progress.push([bytes, total]);
		});
		send?.enqueue(new TextEncoder().encode("a\n"));
		await vi.advanceTimersByTimeAsync(299);
		expect(asked).toEqual(["GET"]);
		await vi.advanceTimersByTimeAsync(1);
		expect(asked).toEqual(["GET", "HEAD"]);
		send?.enqueue(new TextEncoder().encode("1"));
		send?.close();
		await reading;
		expect(progress).toEqual([
			[2, undefined],
			[3, 3],
			[3, 3],
		]);
	});
});
