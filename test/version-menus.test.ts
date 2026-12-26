import { describe, expect, it } from "vitest";

import type { Version } from "../src/sources/source.ts";
import { toNote } from "../src/ui/history.ts";
import { findTelling, spanOptions } from "../src/ui/version-menus.ts";

const versions: Array<Version> = ["2026-03-30", "2026-03-29", "2026-03-20", "2026-02-10"].map(
	(date) => ({ id: date, date: `${date}T12:00:00Z`, message: "" }),
);

const from = new Date("2026-03-30T13:00:00Z");

describe("version menus", () => {
	it("leaves out messages that only repeat the date", () => {
		const messages = [
			"Latest data: Sat Dec 26 13:10:08 UTC 2026",
			"Fix the postcode for Norwich",
			"Latest data: Fri Dec 25 21:37:53 UTC 2026",
			"2026-12-24T10:00:00Z",
		];
		expect([...findTelling(messages)]).toEqual(["Fix the postcode for Norwich"]);
	});

	it("offers how things were a while ago, from the versions already loaded", () => {
		const options = spanOptions(
			{},
			{ from, isLatest: true, shownId: "2026-03-30" },
			versions,
			false,
		);
		expect(options.map(({ label, id }) => [label, id])).toEqual([
			["A week ago", "2026-03-20"],
			// There is no 30 February, so this is the 28th.
			["A month ago", "2026-02-10"],
		]);
	});

	it("leaves out times when nothing had changed, and looks up those further back", async () => {
		const asked: Array<string> = [];
		const findVersionAt = async (date: string): Promise<Version | undefined> => {
			asked.push(date);
			return await Promise.resolve(versions[3]);
		};
		const options = spanOptions(
			{ findVersionAt },
			{ from: new Date("2026-04-20T12:00:00Z"), isLatest: false, shownId: "2026-03-30" },
			versions,
			true,
		);
		expect(options.map(({ label }) => label)).toEqual(["A month earlier", "A year earlier"]);
		expect(asked).toEqual([]);
		expect(await options[1]?.find?.()).toBe("2026-02-10");
		expect(asked[0]).toMatch(/^2025-04-20T\d\d:00:00Z$/u);
	});

	it("keeps counts apart from what else changed", () => {
		const counts = { added: 1, removed: 0, changed: 2 };
		const columns = ["price", "name"];
		expect(toNote({ counts, columns, addedColumns: ["b"], removedColumns: [] })).toEqual({
			text: "1 added, 2 changed in price and name, new column b",
			counts,
			rest: "price, name, new column b",
		});
		const none = { added: 0, removed: 0, changed: 0 };
		expect(toNote({ counts: none, columns: [], addedColumns: [], removedColumns: [] }).rest).toBe(
			"No rows changed",
		);
	});
});
