import type { Locator, Page } from "@playwright/test";
import {
	COUNTER,
	expect,
	expectColumn,
	heading,
	PLACES,
	PLACES_URL,
	placesCsv,
	rowAt,
	shownAddress,
	summaryOf,
	test,
} from "./site.ts";

function openedRow(page: Page, name: string): Locator {
	return page.getByRole("dialog", { name, exact: true });
}

async function openRow(page: Page, line: number): Promise<void> {
	await rowAt(page, line).getByRole("cell").nth(1).click();
	await page.getByRole("button", { name: "See the whole row" }).click();
}

test.beforeEach(({ web }) => {
	web.put(PLACES_URL, placesCsv());
});

test.describe("the Back button", () => {
	test("undoes one change at a time, without loading the file again", async ({ page, web }) => {
		await page.goto(PLACES);
		await heading(page, "people").click();
		await page.getByRole("button", { name: "Sort highest first" }).click();
		await expectColumn(page, 1, ["Place 300"]);
		await rowAt(page, 1).getByText("Leeds").click();
		await page.getByRole("button", { name: "Only show Leeds" }).click();
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");

		await page.goBack();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		await expectColumn(page, 1, ["Place 300"]);
		await page.goBack();
		await expectColumn(page, 1, ["Place 1"]);
		expect(shownAddress(page)).toBe(PLACES);
		await page.goForward();
		await expectColumn(page, 1, ["Place 300"]);
		expect(web.asked.filter((url) => url === PLACES_URL)).toHaveLength(1);
	});

	test("undoes a whole word at once, and empties the box", async ({ page }) => {
		await page.goto(PLACES);
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		const search = page.getByRole("searchbox");
		// Slower than the pause before a search starts, so there are several, but only one step.
		await search.pressSequentially("bath", { delay: 300 });
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");
		await page.goBack();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		await expect(search).toHaveValue("");
	});

	test("goes from a file back to the home page it was opened from", async ({ page }) => {
		await page.goto("/");
		await page.getByRole("textbox", { name: "flatdata.app/" }).fill(PLACES_URL);
		await page.getByRole("button", { name: "Open", exact: true }).click();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		await page.goBack();
		await expect(page.getByRole("heading", { name: "Flat Data" })).toBeVisible();
		await expect(page).toHaveTitle("Flat Data: see any data file as a table");
	});

	test("only counts pages as visits, not changes to a table", async ({ page, web }) => {
		// Counts the way the real script does, by putting its own function in place of the browser's.
		web.put(COUNTER, {
			headers: { "content-type": "text/javascript" },
			body: `
				const views = [location.pathname];
				const push = history.pushState;
				history.pushState = function (...values) {
					push.apply(this, values);
					views.push(location.pathname);
				};
				addEventListener("popstate", () => views.push(location.pathname));
				document.documentElement.countedViews = views;
			`,
		});
		const counted = async (): Promise<string> =>
			await page.evaluate<string>("document.documentElement.countedViews.join(' ')");
		await page.goto("/");
		await expect.poll(counted).toBe("/");
		await page.getByRole("textbox", { name: "flatdata.app/" }).fill("example.com/places.csv");
		await page.keyboard.press("Enter");
		await rowAt(page, 1).getByText("Bath").click();
		await page.getByRole("button", { name: "Only show Bath" }).click();
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");
		await openRow(page, 1);
		await expect(openedRow(page, "Place 1")).toBeVisible();
		await page.goBack();
		await expect(openedRow(page, "Place 1")).toBeHidden();
		await page.goBack();
		await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		expect(await counted()).toBe(`/ ${PLACES}`);
	});
});

test.describe("an open row", () => {
	test("is in the address, however many are looked at, until it is closed", async ({ page }) => {
		await page.goto(PLACES);
		await openRow(page, 3);
		await expect(openedRow(page, "Place 3")).toContainText("Row 3 of 300");
		expect(shownAddress(page)).toBe(`${PLACES}#L3-open`);
		await page.keyboard.press("ArrowRight");
		await expect(openedRow(page, "Place 4")).toBeVisible();
		await page.getByRole("button", { name: "Next row" }).click();
		await expect(openedRow(page, "Place 5")).toBeVisible();
		await expect(page.getByRole("button", { name: "Next row" })).toBeFocused();
		expect(shownAddress(page)).toBe(`${PLACES}#L5-open`);
		await page.goBack();
		await expect(openedRow(page, "Place 5")).toBeHidden();
		expect(shownAddress(page)).toBe(PLACES);
		await page.goForward();
		await expect(openedRow(page, "Place 5")).toBeVisible();
	});

	test("opens from a link, and closing it stays on the page", async ({ page }) => {
		await page.goto(`${PLACES}?sort=people,desc#L2-open`);
		await expect(openedRow(page, "Place 299")).toBeVisible();
		await page.getByRole("button", { name: "Close" }).click();
		await expect(openedRow(page, "Place 299")).toBeHidden();
		await expect(page).toHaveURL(/sort=people,desc#L2$/u);
		await expect(rowAt(page, 2)).toHaveClass(/is-linked/u);
	});

	test("can't go past either end", async ({ page }) => {
		await page.goto(`${PLACES}#L300-open`);
		await expect(openedRow(page, "Place 300")).toBeVisible();
		await expect(page.getByRole("button", { name: "Next row" })).toBeDisabled();
		await expect(page.getByRole("button", { name: "Previous row" })).toBeEnabled();
	});
});

test.describe("a link to a row", () => {
	test("scrolls to it and marks it", async ({ page }) => {
		await page.goto(`${PLACES}#L250`);
		await expect(rowAt(page, 250)).toBeInViewport();
		await expect(rowAt(page, 250)).toHaveClass(/is-linked/u);
	});

	test("says when there's no such row", async ({ page }) => {
		await page.goto(`${PLACES}#L301`);
		await expect(page.getByText("There's no row 301 in this file.")).toBeVisible();
	});

	test("is dropped when sorting moves the rows", async ({ page }) => {
		await page.goto(`${PLACES}#L2`);
		await expect(rowAt(page, 2)).toHaveClass(/is-linked/u);
		await heading(page, "people").click();
		await page.getByRole("button", { name: "Sort highest first" }).click();
		await expectColumn(page, 1, ["Place 300"]);
		expect(shownAddress(page)).toBe(`${PLACES}?sort=people,desc`);
	});
});

test("the table works from the keyboard", async ({ page }) => {
	await page.goto(PLACES);
	const table = page.getByRole("table", { name: "Data" });
	await expect(rowAt(page, 1)).toBeVisible();
	await table.focus();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowDown");
	await expect(table).toHaveAttribute("aria-activedescendant", "row-1");
	await page.keyboard.press("Enter");
	await expect(openedRow(page, "Place 2")).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(openedRow(page, "Place 2")).toBeHidden();
});
