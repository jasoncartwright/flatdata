import type { Locator, Page } from "@playwright/test";
import {
	expect,
	expectColumn,
	PLACES,
	PLACES_URL,
	placesCsv,
	rowAt,
	shownAddress,
	summaryOf,
	test,
} from "./site.ts";

function chips(page: Page): Locator {
	return page.getByRole("list", { name: "Filters" }).getByRole("button");
}

test.beforeEach(({ web }) => {
	web.put(PLACES_URL, placesCsv());
});

test.describe("filters", () => {
	test("find text, and hide it with a !", async ({ page }) => {
		await page.goto(PLACES);
		const box = page.getByRole("combobox", { name: "town: contains" });
		await box.fill("bri");
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");
		await expect(chips(page)).toHaveText(["town contains “bri” ✕"]);
		await box.fill("!bri");
		await expect(summaryOf(page)).toHaveText("278 of 300 rows");
		await chips(page).click();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		await expect(box).toHaveValue("");
	});

	test("suggest values that can be picked from the keyboard", async ({ page }) => {
		await page.goto(PLACES);
		const box = page.getByRole("combobox", { name: "town: contains" });
		await box.fill("e");
		await expect(box).toHaveAttribute("aria-expanded", "true");
		await box.fill("ely");
		await expect(page.getByRole("option").first()).toHaveText(/Only show Ely/u);
		await box.press("ArrowDown");
		await expect(page.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
		await box.press("Enter");
		await expect(page.getByRole("listbox")).toBeHidden();
		await expect(chips(page)).toHaveText(["town: Ely ✕"]);
		// The box is only for typing, so a value that was picked is named above the table.
		await expect(box).toHaveValue("");
		expect(shownAddress(page)).toBe(`${PLACES}?filters=town=%3DEly`);
	});

	test("tick values to show or to hide", async ({ page }) => {
		await page.goto(PLACES);
		await page.getByRole("button", { name: "country: all values" }).click();
		const menu = page.getByRole("dialog", { name: "Filter country" });
		await menu.getByRole("checkbox", { name: /England/u }).check();
		await menu.getByRole("checkbox", { name: /Wales/u }).check();
		await expect(summaryOf(page)).toHaveText("150 of 300 rows");
		await menu.getByRole("radio", { name: "Hide ticked" }).check();
		await expect(page.getByRole("button", { name: "country: Not England, Wales" })).toBeVisible();
		await expectColumn(page, 3, ["Scotland", ""]);
		await menu.getByRole("button", { name: "Show all" }).click();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		expect(shownAddress(page)).toBe(PLACES);
	});

	test("take numbers the way people write them", async ({ page }) => {
		await page.goto(PLACES);
		const [low, high] = [
			page.getByRole("textbox", { name: "people: minimum" }),
			page.getByRole("textbox", { name: "people: maximum" }),
		];
		await low.fill("1,000");
		await expect(summaryOf(page)).toHaveText("201 of 300 rows");
		await high.fill("2,000");
		await expect(summaryOf(page)).toHaveText("101 of 300 rows");
		await expect(chips(page)).toHaveText(["people: 1000 to 2000 ✕"]);
		await page.reload();
		await expect(summaryOf(page)).toHaveText("101 of 300 rows");
		await expect(low).toHaveValue("1000");
		await expect(high).toHaveValue("2000");
	});

	test("take part of a date", async ({ page }) => {
		await page.goto(PLACES);
		await page.getByRole("textbox", { name: "opened: from" }).fill("2020-02");
		await page.getByRole("textbox", { name: "opened: to" }).fill("2020-02");
		await expect(summaryOf(page)).toHaveText("29 of 300 rows");
		await expectColumn(page, 5, ["2020-02-01"]);
	});

	test("show or hide a value that is clicked", async ({ page }) => {
		await page.goto(PLACES);
		await rowAt(page, 1).getByText("Bath").click();
		await page.getByRole("button", { name: "Hide Bath" }).click();
		await expect(summaryOf(page)).toHaveText("278 of 300 rows");
		await rowAt(page, 1).getByText("Wales").click();
		await page.getByRole("button", { name: "Only show Wales" }).click();
		await expect(chips(page)).toHaveText(["town: not Bath ✕", "country: Wales ✕"]);
		await expect(summaryOf(page)).toHaveText("75 of 300 rows");
		await page.getByRole("button", { name: "Clear filters" }).click();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
	});

	test("keep several values apart, and out of the box", async ({ page }) => {
		// Two values once ran together in the box, as "BathLeeds".
		await page.goto(`${PLACES}?filters=${encodeURIComponent("town=%3DBath%0ALeeds")}`);
		await expect(chips(page)).toHaveText(["town: Bath, Leeds"]);
		await expect(page.getByRole("combobox", { name: "town: contains" })).toHaveValue("");
		await chips(page).click();
		await page.getByRole("button", { name: "Take out Bath" }).click();
		await expect(chips(page)).toHaveText(["town: Leeds ✕"]);
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");
	});

	test("can be set by clicking a bar in a chart, and again to stop", async ({ page }) => {
		await page.goto(PLACES);
		const bars = page.getByRole("columnheader", { name: "country" }).locator(".chart g");
		await expect(bars).toHaveCount(4);
		await bars.first().click();
		await expect(summaryOf(page)).toHaveText("75 of 300 rows");
		await bars.first().click();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
	});
});
