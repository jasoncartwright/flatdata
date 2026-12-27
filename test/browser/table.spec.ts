import {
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

/** An ID, a name and 20 more columns, with one value in the last that is nowhere else. */
const WIDE = [
	["id", "name", ...Array.from({ length: 20 }, (_, index) => `c${String(index + 1)}`)],
	["a1", "First", ...Array.from({ length: 19 }, () => "v1"), "v1 needle"],
	["a2", "Second", ...Array.from({ length: 20 }, () => "v2")],
]
	.map((row) => row.join(","))
	.join("\n");

test.beforeEach(({ web }) => {
	web.put(PLACES_URL, placesCsv());
});

test.describe("the table", () => {
	test("shows a file's rows, and asks its site only once", async ({ page, web }) => {
		await page.goto(PLACES);
		await expect(summaryOf(page)).toHaveText("300 rows");
		await expect(page).toHaveTitle("places.csv - Flat Data");
		await expect(rowAt(page, 1).getByRole("gridcell")).toHaveText([
			"1",
			"Place 1",
			"Bath",
			"England",
			"10",
			"2020-01-01",
		]);
		expect(web.asked.filter((url) => url === PLACES_URL)).toHaveLength(1);
	});

	test("keeps only the rows in sight on the page", async ({ page, web }) => {
		web.put(PLACES_URL, placesCsv(20_000));
		await page.goto(PLACES);
		await expect(summaryOf(page)).toHaveText("20,000 rows");
		// The table only has its full height once rows are drawn.
		await expect(rowAt(page, 1)).toContainText("Place 1");
		await page.locator(".scroller").evaluate((scroller) => {
			scroller.scrollTop = scroller.scrollHeight;
		});
		await expect(rowAt(page, 20_000)).toContainText("Place 20000");
		await expect(rowAt(page, 1)).toHaveCount(0);
		expect(await page.locator(".body .row").count()).toBeLessThan(100);
	});

	test("sorts from a column's menu, and says so to screen readers", async ({ page }) => {
		await page.goto(PLACES);
		await heading(page, "people").click();
		await page.getByRole("button", { name: "Sort highest first" }).click();
		await expectColumn(page, 1, ["Place 300", "Place 299"]);
		await expect(page.getByRole("columnheader", { name: "people" })).toHaveAttribute(
			"aria-sort",
			"descending",
		);
		expect(shownAddress(page)).toBe(`${PLACES}?sort=people,desc`);

		await heading(page, "people").click();
		await page.getByRole("button", { name: "Stop sorting" }).click();
		await expectColumn(page, 1, ["Place 1", "Place 2"]);
		expect(shownAddress(page)).toBe(PLACES);
	});

	test("opens a column's menu wherever its heading is clicked", async ({ page }) => {
		// Something drawn over part of the button once stopped its arrow from working.
		await page.goto(PLACES);
		for (const name of ["name", "town", "country", "people", "opened"]) {
			const button = heading(page, name);
			await expect(button).toBeVisible();
			const box = (await button.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
			for (const x of [box.x + 4, box.x + box.width / 2, box.x + box.width - 4]) {
				await page.mouse.click(x, box.y + box.height / 2);
				await expect(page.getByRole("dialog", { name })).toBeVisible();
				await page.keyboard.press("Escape");
				await expect(page.getByRole("dialog", { name })).toBeHidden();
			}
		}
	});

	test("searches every column, and marks what it found", async ({ page }) => {
		await page.goto(PLACES);
		await page.getByRole("searchbox", { name: "Search every column" }).fill("bath scotland");
		await expect(summaryOf(page)).toHaveText("11 of 300 rows");
		await expect(rowAt(page, 1).locator("mark")).toHaveText(["Bath", "Scotland"]);
		await expect(page).toHaveURL(/\?q=bath\+scotland$/u);
		await page.getByRole("searchbox").fill("nowhere");
		await expect(page.getByText("No rows match your search.")).toBeVisible();
	});

	test("offers a way back when no rows match", async ({ page }) => {
		await page.goto(`${PLACES}?q=nowhere&filters=country%3D%253DWales`);
		await expect(page.getByText("No rows match your search and filter.")).toBeVisible();
		await page.getByRole("button", { name: "Clear both" }).click();
		await expect(summaryOf(page)).toHaveText("300 rows");
		await expect(page.getByRole("searchbox")).toHaveValue("");
		expect(shownAddress(page)).toBe(PLACES);
	});

	test("says which columns a search found its words in, and goes to them", async ({
		page,
		web,
	}) => {
		web.put(PLACES_URL, WIDE);
		await page.setViewportSize({ width: 900, height: 600 });
		await page.goto(`${PLACES}?q=needle`);
		const found = page.locator(".found-in");
		await expect(found).toHaveText("Found in c20");
		await expect(heading(page, "c20")).not.toBeInViewport();
		await found.getByRole("button", { name: "c20" }).click();
		await expect(heading(page, "c20")).toBeInViewport();
		await expect(rowAt(page, 1).locator("mark")).toHaveText("needle");

		await page.getByRole("searchbox").fill("v1");
		await expect(found).toHaveText("Found in c1 and 19 more");
		await found.getByRole("button", { name: "19 more" }).click();
		await page.getByRole("button", { name: "c12" }).click();
		await expect(heading(page, "c12")).toBeInViewport();
		await page.getByRole("searchbox").fill("");
		await expect(found).toBeHidden();
	});

	test("keeps names in sight rather than IDs", async ({ page, web }) => {
		web.put(PLACES_URL, WIDE);
		await page.setViewportSize({ width: 900, height: 600 });
		await page.goto(PLACES);
		await expect(page.locator(".column-name").first()).toHaveText("name");
		await page.locator(".scroller").evaluate((scroller) => {
			scroller.scrollLeft = scroller.scrollWidth;
		});
		await expect(heading(page, "c20")).toBeInViewport();
		await expect(heading(page, "name")).toBeInViewport();
		await page.goto(`${PLACES}?stickyColumnName=id`);
		await expect(page.locator(".column-name").first()).toHaveText("id");
	});

	test("finds, hides and brings back columns, and keeps them in the address", async ({ page }) => {
		await page.goto(PLACES);
		const count = page.locator(".columns-button");
		const list = page.getByRole("dialog", { name: "Columns" });
		await count.click();
		await list.getByRole("button", { name: "Hide town" }).click();
		await expect(count).toHaveText("4 of 5 columns");
		await expect(heading(page, "town")).toHaveCount(0);
		expect(shownAddress(page)).toBe(`${PLACES}?showColumns=name,country,people,opened`);

		await list.getByRole("button", { name: "Hide all" }).click();
		await expect(count).toHaveText("1 of 5 columns");
		await expect(list.getByRole("button", { name: "Hide name" })).toBeDisabled();
		await list.getByRole("button", { name: "Show people" }).click();
		await expect(page.locator(".column-name")).toHaveText(["name", "people"]);

		// Choosing a hidden one by its name brings it back.
		await list.getByRole("searchbox", { name: "Find a column" }).fill("OPEN");
		await page.keyboard.press("Enter");
		await expect(list).toBeHidden();
		await expect(page.locator(".column-name")).toHaveText(["name", "people", "opened"]);
		await expect(heading(page, "opened")).toBeFocused();

		await page.goBack();
		await expect(page.locator(".column-name")).toHaveText(["name", "people"]);
		await page.reload();
		await expect(page.locator(".column-name")).toHaveText(["name", "people"]);
		await rowAt(page, 1).getByText("Place 1").click();
		await page.getByRole("button", { name: "See the whole row" }).click();
		await expect(page.locator(".details dt")).toHaveCount(5);
	});

	test("goes to the search box for Ctrl+F or ⌘F, once", async ({ page }) => {
		await page.goto(`${PLACES}?q=bath`);
		await expect(rowAt(page, 1)).toContainText("Bath");
		const isApple = await page.evaluate(() => /Mac/u.test(navigator.platform));
		const press = async (): Promise<boolean> =>
			await page.evaluate((isMeta) => {
				const event = new KeyboardEvent("keydown", {
					key: "f",
					ctrlKey: !isMeta,
					metaKey: isMeta,
					bubbles: true,
					cancelable: true,
				});
				// It is false if the page kept the key from the browser.
				return (document.activeElement ?? document.body).dispatchEvent(event);
			}, isApple);
		expect(await press()).toBe(false);
		await expect(page.getByRole("searchbox")).toBeFocused();
		expect(await press()).toBe(true);
	});

	test("copies a link, and says what it keeps", async ({ page }) => {
		await page.addInitScript(() => {
			Object.defineProperty(navigator, "clipboard", {
				value: {
					writeText: async (text: string) => {
						document.title = text;
						await Promise.resolve();
					},
				},
			});
		});
		await page.goto(`${PLACES}?q=bath&sort=people,desc`);
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");
		await page.getByRole("button", { name: "Share" }).click();
		const copy = page.getByRole("button", { name: /^Copy link/u });
		await expect(copy).toContainText("Opens this file with your search and sort");
		await copy.click();
		await expect(copy).toContainText("Copied");
		await expect(page).toHaveTitle(page.url());
	});

	test("puts what a phone has no room for in one menu", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 700 });
		await page.goto(PLACES);
		await expect(summaryOf(page)).toHaveText("300 rows");
		const more = page.getByRole("button", { name: "More" });
		await expect(page.getByRole("button", { name: "Share" })).toBeHidden();
		await more.click();
		await expect(page.getByRole("link", { name: "View on example.com" })).toHaveAttribute(
			"href",
			PLACES_URL,
		);
		await page.getByRole("button", { name: "Share" }).click();
		const copy = page.getByRole("button", { name: /^Copy link/u });
		await expect(copy).toBeInViewport();
		const [below, above] = [await copy.boundingBox(), await more.boundingBox()];
		expect(below?.y).toBeGreaterThan(above?.y ?? Infinity);
	});

	test("keeps the first column in sight, or another one", async ({ page }) => {
		await page.setViewportSize({ width: 500, height: 600 });
		await page.goto(PLACES);
		await expect(rowAt(page, 1)).toContainText("Place 1");
		await heading(page, "town").click();
		await page.getByRole("button", { name: "Pin column", exact: true }).click();
		await expect(page.locator(".column-name").first()).toHaveText("town");
		expect(shownAddress(page)).toBe(`${PLACES}?stickyColumnName=town`);
		await page.locator(".scroller").evaluate((scroller) => {
			scroller.scrollLeft = scroller.scrollWidth;
		});
		await expect(heading(page, "opened")).toBeInViewport();
		await expect(heading(page, "town")).toBeInViewport();
	});

	test("opens a column's menu from the arrow beside its name", async ({ page }) => {
		// The arrow is drawn over the button, and once took the clicks meant for it.
		await page.goto(PLACES);
		const box = page.locator(".heading").filter({ has: heading(page, "people") });
		await box.hover();
		const { width, height } = (await box.boundingBox()) ?? { width: 0, height: 0 };
		await box.click({ position: { x: width - 8, y: height / 2 } });
		await expect(page.getByRole("dialog", { name: "people" })).toBeVisible();
	});

	test("sums up a column, and filters by one of its values", async ({ page }) => {
		await page.goto(PLACES);
		await heading(page, "country").click();
		await page.getByRole("button", { name: /^Summary/u }).click();
		const panel = page.getByRole("dialog", { name: "country" });
		await expect(panel.getByRole("row", { name: "Empty rows" })).toContainText("25% 75");
		await panel.getByRole("button", { name: /Wales/u }).click();
		await expect(panel).toBeHidden();
		await expect(summaryOf(page)).toHaveText("75 of 300 rows");
	});

	test("adds up a column of numbers, for the rows being shown", async ({ page }) => {
		await page.goto(PLACES);
		const panel = page.getByRole("dialog", { name: "people" });
		const total = panel.getByRole("row", { name: "Total" });
		await heading(page, "people").click();
		await page.getByRole("button", { name: /^Summary/u }).click();
		await expect(total).toContainText("451,500");

		await page.goto(`${PLACES}?filters=people%3D10,40`);
		await expect(summaryOf(page)).toHaveText("4 of 300 rows");
		await heading(page, "people").click();
		await page.getByRole("button", { name: /^Summary/u }).click();
		await expect(total).toContainText("100");
	});

	for (const { what, choice, text } of [
		{
			what: "rows being shown",
			choice: "",
			text: "name,town,country,people,opened\r\nPlace 300,Leeds,,3000,2020-10-26\r\n",
		},
		{
			what: "columns being shown",
			choice: "&showColumns=people,name",
			text: "name,people\r\nPlace 300,3000\r\n",
		},
	]) {
		test(`downloads only the ${what}`, async ({ page }) => {
			await page.goto(`${PLACES}?filters=name%3DPlace%20300&sort=people,desc${choice}`);
			await expect(summaryOf(page)).toHaveText("1 of 300 rows");
			await page.getByRole("button", { name: "Download" }).click();
			const waiting = page.waitForEvent("download");
			await page.getByRole("button", { name: "These rows as CSV" }).click();
			const download = await waiting;
			expect(download.suggestedFilename()).toBe("places.csv");
			const chunks: Array<Buffer> = [];
			for await (const chunk of await download.createReadStream()) {
				chunks.push(Buffer.from(chunk));
			}
			expect(Buffer.concat(chunks).toString()).toBe(text);
		});
	}

	test("shows each list in a JSON file as a tab", async ({ page, web }) => {
		web.put(
			"https://example.com/x.json",
			JSON.stringify({ people: [{ a: 1 }], towns: ["x", "y"] }),
		);
		await page.goto("/example.com/x.json");
		const tabs = page.getByRole("navigation", { name: "Lists in this file" });
		await tabs.getByRole("button", { name: /towns/u }).click();
		await expect(summaryOf(page)).toHaveText("2 rows, 1 column");
		await expect(tabs.getByRole("button", { name: /towns/u })).toBeFocused();
		expect(shownAddress(page)).toBe("/example.com/x.json?tab=towns");
		await page.reload();
		await expect(summaryOf(page)).toHaveText("2 rows, 1 column");
	});

	test("never treats what is in a file as HTML", async ({ page, web }) => {
		const nasty = '<img src=x onerror="document.title=1">';
		web.put(
			"https://example.com/x.json",
			JSON.stringify([{ [nasty]: nasty, link: "javascript:alert(1)" }]),
		);
		await page.goto("/example.com/x.json");
		await expect(rowAt(page, 1)).toContainText(nasty);
		await expect(heading(page, nasty)).toBeVisible();
		await expect(page.locator(".table img")).toHaveCount(0);
		await expect(rowAt(page, 1).locator('a[href^="javascript"]')).toHaveCount(0);
	});
});
