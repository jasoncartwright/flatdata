import type { Page } from "@playwright/test";
import {
	expect,
	expectColumn,
	expectNoFaults,
	heading,
	PLACES,
	PLACES_URL,
	placesCsv,
	rowAt,
	summaryOf,
	test,
} from "./site.ts";

/** More columns than fit, so that most of them have to be scrolled to. */
const WIDE = [
	["name", ...Array.from({ length: 20 }, (_, index) => `c${String(index + 1)}`)],
	["First", ...Array.from({ length: 20 }, (_, index) => `v${String(index + 1)}`)],
	["Second", ...Array.from({ length: 20 }, (_, index) => `w${String(index + 1)}`)],
]
	.map((row) => row.join(","))
	.join("\n");

test.beforeEach(({ web }) => {
	web.put(PLACES_URL, placesCsv());
});

/** Everything that opens over a file, and how to get to it. */
const OPENED: Record<string, (page: Page) => Promise<void>> = {
	"a value's menu": async (page) => {
		await rowAt(page, 1).getByText("England").click();
		await expect(page.getByRole("dialog", { name: "country: England" })).toBeVisible();
	},
	"a filter's label": async (page) => {
		await rowAt(page, 1).getByText("England").click();
		await page.getByRole("button", { name: "Only show England" }).click();
		await expect(page.getByRole("list", { name: "Filters" })).toBeVisible();
	},
	"a column's menu": async (page) => {
		await heading(page, "people").click();
		await expect(page.getByRole("dialog", { name: "people" })).toBeVisible();
	},
	"a column's summary": async (page) => {
		await heading(page, "people").click();
		await page.getByRole("button", { name: "Summary" }).click();
		await expect(page.getByRole("heading", { name: "people" })).toBeVisible();
	},
	"a list to tick": async (page) => {
		await page.getByRole("button", { name: /^country:/u }).click();
		await expect(page.getByRole("dialog", { name: "Filter country" })).toBeVisible();
	},
	"the list of columns": async (page) => {
		await page.locator(".columns-button").click();
		await expect(page.getByRole("dialog", { name: "Columns" })).toBeVisible();
	},
	"the Embed window": async (page) => {
		await page.getByRole("button", { name: "Share" }).click();
		await page.getByRole("button", { name: /^Embed/u }).click();
		await expect(page.getByRole("dialog", { name: "Embed" })).toBeVisible();
	},
};

// Each check takes a second or two, and more in some browsers, so each has a test of its own.
for (const colorScheme of ["light", "dark"] as const) {
	test.describe(`automatic checks, in ${colorScheme} colours`, () => {
		test.use({ colorScheme });

		for (const address of [
			"/",
			"/docs",
			"/docs/opening-files",
			"/docs/using-the-table",
			"/docs/writing-links",
			"/example.com/missing.csv",
		]) {
			test(`of ${address}`, async ({ page }) => {
				await page.goto(address);
				await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
				await expectNoFaults(page, address);
			});
		}

		test("of a file", async ({ page }) => {
			await page.goto(`${PLACES}?q=bath`);
			await expect(rowAt(page, 1)).toContainText("Bath");
			await expectNoFaults(page, "a file");
		});

		for (const [name, open] of Object.entries(OPENED)) {
			test(`of ${name}`, async ({ page }) => {
				await page.goto(`${PLACES}?q=bath`);
				await expect(rowAt(page, 1)).toContainText("Bath");
				await open(page);
				await expectNoFaults(page, name);
			});
		}

		test("of a whole row", async ({ page }) => {
			await page.goto(`${PLACES}#L2-open`);
			await expect(page.getByRole("dialog", { name: "Place 2" })).toBeVisible();
			await expectNoFaults(page, "a whole row");
		});

		test("of an embed", async ({ page }) => {
			await page.goto(`/embed${PLACES}`);
			await expect(rowAt(page, 1)).toContainText("Bath");
			// It is part of someone else's page, which has a main heading of its own.
			await expectNoFaults(page, "an embed", ["page-has-heading-one"]);
		});
	});
}

test.describe("the keyboard", () => {
	test("opens a whole row, as long as only up and down are used", async ({ page }) => {
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("Bath");
		const table = page.getByRole("grid", { name: "Data" });
		await table.focus();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await expect(table).toHaveAttribute("aria-activedescendant", "row-1");
		await page.keyboard.press("Enter");
		await expect(page.getByRole("dialog", { name: "Place 2", exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog", { name: "Place 2", exact: true })).toBeHidden();
		await expect(table).toBeFocused();
	});

	test("opens a whole row after a click, as the click chose no cell", async ({ page }) => {
		await page.goto(PLACES);
		const cell = rowAt(page, 3).getByText("Cardiff");
		await cell.click();
		await page.keyboard.press("Escape");
		await expect(page.locator(".is-current")).toHaveCount(0);
		await page.keyboard.press("Enter");
		await expect(page.getByRole("dialog", { name: "Place 3", exact: true })).toBeVisible();
	});

	test("goes to a cell, and filters by its value", async ({ page }) => {
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("Bath");
		const table = page.getByRole("grid", { name: "Data" });
		await table.focus();
		for (const key of ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight"]) {
			await page.keyboard.press(key);
		}
		const current = page.locator(".is-current");
		await expect(current).toHaveText("Bristol");
		await expect(table).toHaveAttribute(
			"aria-activedescendant",
			(await current.getAttribute("id")) ?? "",
		);
		await page.keyboard.press("ArrowUp");
		await expect(current).toHaveText("Bath");

		await page.keyboard.press("Enter");
		const menu = page.getByRole("dialog", { name: "town: Bath" });
		await expect(menu.getByRole("button", { name: "Only show Bath" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		await expect(table).toBeFocused();
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");

		// It carries on in the same column.
		await expectColumn(page, 1, ["Place 1", "Place 15"]);
		await expect(table).not.toHaveAttribute("aria-activedescendant");
		await page.keyboard.press("ArrowDown");
		await expect(current).toHaveText("Bath");
	});

	test("goes back to the whole row to the left of the first cell", async ({ page }) => {
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("Bath");
		const table = page.getByRole("grid", { name: "Data" });
		await table.focus();
		await page.keyboard.press("ArrowRight");
		await expect(page.locator(".is-current")).toHaveText("Place 1");
		await page.keyboard.press("ArrowLeft");
		await expect(page.locator(".is-current")).toHaveCount(0);
		await expect(table).toHaveAttribute("aria-activedescendant", "row-0");
	});

	test("scrolls sideways to keep the cell in sight", async ({ page, web }) => {
		web.put(PLACES_URL, WIDE);
		await page.setViewportSize({ width: 800, height: 500 });
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("First");
		await page.getByRole("grid", { name: "Data" }).focus();
		const current = page.locator(".is-current");
		for (const value of ["First", ...Array.from({ length: 20 }, (_, at) => `v${String(at + 1)}`)]) {
			await page.keyboard.press("ArrowRight");
			await expect(current).toHaveText(value);
			await expect(current).toBeInViewport({ ratio: 0.99 });
		}
		// There is nothing further.
		await page.keyboard.press("ArrowRight");
		await expect(current).toHaveText("v20");
		await page.keyboard.press("Enter");
		await expect(page.getByRole("dialog", { name: "c20: v20" })).toBeVisible();
	});

	test("leaves keys with Alt, Ctrl or ⌘ to the browser", async ({ page }) => {
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("Bath");
		const kept = await page.getByRole("grid", { name: "Data" }).evaluate((table) =>
			["altKey", "ctrlKey", "metaKey"].filter((held) => {
				const event = new KeyboardEvent("keydown", {
					key: "ArrowRight",
					[held]: true,
					cancelable: true,
				});
				return !table.dispatchEvent(event);
			}),
		);
		expect(kept).toEqual([]);
	});
});

test("numbers the columns in the order they are shown", async ({ page }) => {
	await page.goto(`${PLACES}?stickyColumnName=people&showColumns=name,country,people`);
	await expect(rowAt(page, 1)).toContainText("Place 1");
	const table = page.getByRole("grid", { name: "Data" });
	await expect(table).toHaveAttribute("aria-colcount", "4");
	for (const cells of [table.getByRole("columnheader"), rowAt(page, 1).getByRole("gridcell")]) {
		const numbers = await cells.evaluateAll((all) =>
			all.map((cell) => cell.getAttribute("aria-colindex")),
		);
		expect(numbers).toEqual(["1", "2", "3", "4"]);
	}
});

test("a file's page has its name as the main heading, out of sight", async ({ page }) => {
	await page.goto(PLACES);
	await expect(summaryOf(page)).toHaveText("300 rows");
	const name = page.getByRole("heading", { level: 1 });
	await expect(name).toHaveText("places.csv");
	const { width = 0, height = 0 } = (await name.boundingBox()) ?? {};
	expect(Math.max(width, height)).toBeLessThanOrEqual(1);
});

test.describe("links that skip the table", () => {
	test("show only while they have the focus", async ({ page, browserName }) => {
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("Bath");
		const start = page.getByRole("link", { name: "Skip to the table" });
		const past = page.getByRole("link", { name: "Skip the table" });
		const widthOf = async (link: typeof start): Promise<number> =>
			(await link.boundingBox())?.width ?? 0;
		expect(await widthOf(start)).toBeLessThanOrEqual(1);
		expect(await widthOf(past)).toBeLessThanOrEqual(1);
		// Safari only goes to links with Option held, unless it is told to.
		await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
		await expect(start).toBeFocused();
		expect(await widthOf(start)).toBeGreaterThan(50);
		await page.keyboard.press("Enter");
		await expect(page.getByRole("grid", { name: "Data" })).toBeFocused();
		expect(await widthOf(start)).toBeLessThanOrEqual(1);
		await expect(page).toHaveURL(new RegExp(`${PLACES}$`, "u"));
	});

	test("lead to what comes after it", async ({ page, browserName }) => {
		await page.goto(`/embed${PLACES}`);
		await expect(rowAt(page, 1)).toContainText("Bath");
		await page.getByRole("link", { name: "Skip the table" }).focus();
		await page.keyboard.press("Enter");
		await expect(page.getByText("End of the table")).toBeFocused();
		await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
		await expect(page.getByRole("link", { name: "Open in Flat Data" })).toBeFocused();
	});
});

test("icons and charts can be seen with a contrast theme", async ({ page, browserName }) => {
	test.skip(browserName !== "chromium", "Only Chromium can pretend to have one.");
	await page.emulateMedia({ forcedColors: "active" });
	await page.goto(`${PLACES}#L2-open`);
	const close = page.getByRole("button", { name: "Close" });
	await expect(close).toBeVisible();
	const [icon, behind] = await close.evaluate((button) => [
		getComputedStyle(button, "::before").backgroundColor,
		getComputedStyle(document.body).backgroundColor,
	]);
	expect(icon).not.toBe(behind);
	await close.click();
	const fills = await page
		.locator(".chart")
		.filter({ has: page.locator("svg") })
		.first()
		.evaluate((chart) =>
			[".bar-all", ".bar-shown"].map((bar) => {
				const element = chart.querySelector(bar);
				return element ? getComputedStyle(element).fillOpacity : "";
			}),
		);
	expect(fills).toEqual(["0.4", "1"]);
});
