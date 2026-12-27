/**
 * Runs each test against the built site, with a made-up web around it. Nothing leaves the computer:
 * any address that a test doesn't set up is answered with a 404.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { test as base, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

export { expect } from "@playwright/test";

interface Answer {
	body?: string | Buffer;
	status?: number;
	headers?: Record<string, string>;
	/** Set for a site that doesn't let other sites read it, which looks like a failure to a browser. */
	isBlocked?: boolean;
}

export interface Web {
	/** Puts something at an address. Those with a query have to be asked for exactly. */
	put: (url: string, answer: Answer | string) => void;
	/** Every address that was asked for, in order. */
	asked: Array<string>;
	/** The access tokens sent to each address that was sent one. */
	tokens: Map<string, string>;
	/** Errors on the page and anything its security policy stopped. A test fails if any are left. */
	problems: Array<string>;
}

export const COUNTER = "https://fiveb.ar/js/tally.js";

export const test = base.extend<{ web: Web }>({
	web: [
		async ({ context }, use) => {
			const answers = new Map<string, Answer>([
				[COUNTER, { headers: { "content-type": "text/javascript" } }],
			]);
			const tokens = new Map<string, string>();
			const asked: Array<string> = [];
			const problems: Array<string> = [];
			context.on("weberror", (error) => {
				problems.push(error.error().message);
			});
			context.on("console", (message) => {
				if (/content.security.policy/iu.test(message.text())) {
					problems.push(message.text());
				}
			});
			await context.route(/^https:/u, async (route) => {
				const url = route.request().url();
				const { authorization } = route.request().headers();
				if (route.request().method() !== "OPTIONS") {
					asked.push(url);
				}
				if (authorization !== undefined) {
					tokens.set(url, authorization);
				}
				const answer = answers.get(url) ?? { status: 404 };
				if (answer.isBlocked) {
					await route.abort();
					return;
				}
				await route.fulfill({
					status: answer.status ?? 200,
					body: answer.body ?? "",
					headers: {
						"access-control-allow-origin": "*",
						"access-control-allow-headers": "accept, authorization, range",
						...answer.headers,
					},
				});
			});
			await use({
				asked,
				tokens,
				problems,
				put: (url, answer) => {
					answers.set(url, typeof answer === "string" ? { body: answer } : answer);
				},
			});
			expect(problems, "errors on the page").toEqual([]);
		},
		{ auto: true },
	],
});

const TOWNS =
	"Bath,Bristol,Cardiff,Derby,Exeter,Leeds,Newport,Norwich,Oxford,Perth,Truro,York,Ely,Wells";
const COUNTRIES = ["England", "Wales", "Scotland", ""];

export const PLACES_URL = "https://example.com/places.csv";
export const PLACES = "/example.com/places.csv";
export const PLACE_COUNT = 300;

/**
 * A file with a column of each kind: names that are all different, towns that repeat, countries few
 * enough to tick, numbers and dates. Row 1 is Place 1, whose people number 10, and so on.
 */
export function placesCsv(count = PLACE_COUNT): string {
	const towns = TOWNS.split(",");
	const rows = Array.from({ length: count }, (_, index) => {
		const date = new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10);
		return [
			`Place ${String(index + 1)}`,
			towns[index % towns.length],
			COUNTRIES[index % COUNTRIES.length],
			(index + 1) * 10,
			date,
		].join(",");
	});
	return ["name,town,country,people,opened", ...rows].join("\n");
}

/** The cells of one row, by its number. */
export function rowAt(page: Page, line: number): Locator {
	return page.locator(`#row-${String(line - 1)}`);
}

/** The values in a column, for the rows from the top that are asked for. */
export async function expectColumn(
	page: Page,
	column: number,
	values: Array<string>,
): Promise<void> {
	for (const [index, value] of values.entries()) {
		const cell = rowAt(page, index + 1).locator(`[aria-colindex="${String(column + 1)}"]`);
		await expect(cell).toHaveText(value);
	}
}

/** What the page says about how many rows there are. */
export function summaryOf(page: Page): Locator {
	return page.locator(".table .summary");
}

/** The button with a column's name on it, which opens its menu. */
export function heading(page: Page, name: string): Locator {
	return page.locator(".column-name").getByText(name, { exact: true });
}

/** The part of the address after the site, decoded once so that it can be read. */
export function shownAddress(page: Page): string {
	const { pathname, search, hash } = new URL(page.url());
	return pathname + decodeURIComponent(search.replaceAll("+", " ")) + hash;
}

/** Runs axe's checks on the page as it is now. They find about half of what can go wrong. */
export async function expectNoFaults(page: Page, state: string, without: Array<string> = []) {
	// The preview in the Embed window is a page of its own, which is checked by itself.
	const axe = new AxeBuilder({ page }).exclude("iframe").disableRules(without);
	const { violations } = await axe.analyze();
	const faults = violations.flatMap(({ id, help, nodes }) =>
		nodes.map(({ html }) => `${id}: ${help}: ${html}`),
	);
	expect(faults, state).toEqual([]);
}
