import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ListError, readList } from "../src/sources/api.ts";
import { forgetToken, getToken, hasTokens, isToken, saveToken } from "../src/sources/tokens.ts";
import { listMessage } from "../src/ui/messages.ts";
import { MemoryStorage } from "./memory-storage.ts";

const URL = "https://api.github.com/repos/a/b/commits";
const NOW = new Date("2026-12-27T12:00:00Z");

let respond: () => Response = () => Response.json([1, 2]);
let requests = 0;

async function read(): Promise<number> {
	return await readList(URL, (body: Array<number>) => body.length);
}

async function failure(response: Response): Promise<ListError> {
	respond = () => response;
	const error: unknown = await read().catch((error_: unknown) => error_);
	if (!(error instanceof ListError)) {
		throw new TypeError("It should have failed with a ListError");
	}
	return error;
}

/** What storage does when it is full, or switched off. */
function refuse(): never {
	throw new DOMException("No", "SecurityError");
}

beforeEach(() => {
	vi.useFakeTimers({ now: NOW });
	requests = 0;
	respond = () => Response.json([1, 2]);
	vi.stubGlobal("sessionStorage", new MemoryStorage());
	vi.stubGlobal("localStorage", new MemoryStorage());
	vi.stubGlobal("fetch", async () => {
		requests += 1;
		return await Promise.resolve(respond());
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("lists from a site", () => {
	it("are kept for ten minutes", async () => {
		expect(await read()).toBe(2);
		vi.advanceTimersByTime(10 * 60 * 1000 - 1);
		expect(await read()).toBe(2);
		expect(requests).toBe(1);
		vi.advanceTimersByTime(1);
		expect(await read()).toBe(2);
		expect(requests).toBe(2);
	});

	it("still load when the browser won't keep anything", async () => {
		vi.spyOn(sessionStorage, "setItem").mockImplementation(refuse);
		vi.spyOn(sessionStorage, "getItem").mockImplementation((key) =>
			key.startsWith("list:") ? refuse() : null,
		);
		expect(await read()).toBe(2);
		expect(await read()).toBe(2);
		expect(requests).toBe(2);
	});

	it.each([
		["not_found", 404, {}],
		["not_found", 422, {}],
		["not_found", 401, {}],
		["rate_limited", 429, {}],
		["rate_limited", 403, { "x-ratelimit-remaining": "0" }],
		["unavailable", 403, { "x-ratelimit-remaining": "9" }],
		["unavailable", 500, {}],
	])("say %s for a %i with %j", async (code, status, headers) => {
		expect((await failure(new Response("", { status, headers }))).code).toBe(code);
	});

	it("say when the token is wrong", async () => {
		saveToken("github.com", "not-a-real-token", false);
		expect((await failure(new Response("", { status: 401 }))).code).toBe("bad_token");
	});

	it("say when there's no answer", async () => {
		vi.stubGlobal("fetch", async () => await Promise.reject(new TypeError("Failed")));
		await expect(read()).rejects.toMatchObject({ code: "unavailable" });
	});

	it.each([
		["a time", { "x-ratelimit-reset": String(NOW.getTime() / 1000 + 90) }, 90],
		["GitLab's time", { "ratelimit-reset": String(NOW.getTime() / 1000 + 60) }, 60],
		["seconds left", { ratelimit: '"api";r=0;t=30' }, 30],
	])("say when a limit ends, from %s", async (_, headers, seconds) => {
		const { retryAt } = await failure(new Response("", { status: 429, headers }));
		expect(retryAt).toEqual(new Date(NOW.getTime() + seconds * 1000));
	});
});

describe("what people are told", () => {
	it("offers a token only where one would help", () => {
		const limit = new ListError("rate_limited");
		expect(listMessage(limit, "GitHub").text).toContain("use an access token");
		const publicOnly = new ListError("rate_limited", { isPublicOnly: true });
		expect(listMessage(publicOnly, "Codeberg").text).not.toContain("token");
		const missing = new ListError("not_found", { thing: "Dataset", isPublicOnly: true });
		expect(listMessage(missing, "Hugging Face")).toMatchObject({ title: "Dataset not found" });
		expect(listMessage(missing, "Hugging Face").text).not.toContain("token");
	});

	it("says something useful about any other error", () => {
		expect(listMessage(new Error("Oops"), "GitHub").title).toBe("GitHub didn't answer");
		expect(listMessage(new ListError("not_found"), "GitHub", "owner").title).toBe(
			"Nobody by that name",
		);
	});
});

describe("tokens", () => {
	it("leave the site working when storage is switched off", () => {
		vi.stubGlobal("sessionStorage", undefined);
		Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: refuse });
		expect(getToken("github.com")).toBeUndefined();
		expect(hasTokens()).toBe(false);
		expect(saveToken("github.com", "not-a-real-token", false)).toBe(false);
		expect(() => {
			forgetToken("github.com");
		}).not.toThrow();
	});

	it("are checked before they are saved", () => {
		expect(isToken("github_pat_11ABC.def-9")).toBe(true);
		for (const text of ["", "short", "two words here", "line\nbreak-in-it", "x".repeat(401)]) {
			expect(isToken(text)).toBe(false);
		}
	});
});
