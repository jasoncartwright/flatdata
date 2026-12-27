import { expect, PLACES, PLACES_URL, placesCsv, summaryOf, test } from "./site.ts";

test.describe("the home page", () => {
	test("explains an address that it can't open", async ({ page }) => {
		await page.goto("/");
		const box = page.getByRole("textbox", { name: "flatdata.app/" });
		await box.fill("github.com");
		await box.press("Enter");
		await expect(page.getByRole("alert")).toContainText("Add the repository's name too");
		await expect(box).toBeFocused();
		await box.fill("not.an address");
		await box.press("Enter");
		await expect(page.getByRole("alert")).toContainText("Paste the address of a data file");
	});

	test("shows one category of examples at a time", async ({ page }) => {
		await page.goto("/");
		const lists = page.locator(".examples ul");
		const names = await lists.evaluateAll((all) => all.map((list) => list.ariaLabel ?? ""));
		expect(names.length).toBeGreaterThan(1);
		for (const name of names) {
			await page.locator(".categories").getByText(name, { exact: true }).click();
			await expect(lists.filter({ visible: true })).toHaveAttribute("aria-label", name);
		}
	});

	test("is at one address", async ({ page }) => {
		await page.goto("/home");
		await expect(page).toHaveURL(/:\d+\/$/u);
	});
});

test.describe("the docs", () => {
	test("open from the home page", async ({ page }) => {
		await page.goto("/");
		await page.getByRole("link", { name: "Read the docs" }).click();
		await expect(page).toHaveURL(/\/docs$/u);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	});

	test("send old links to where the section is now, and mark it", async ({ page }) => {
		await page.goto("/docs#github");
		await expect(page).toHaveURL(/\/docs\/opening-files#github$/u);
		await expect(page.locator(".docs-contents [aria-current]")).toHaveAttribute("href", "#github");
	});
});

test("connects early to the site a file is on, and to no other", async ({ page, web }) => {
	web.put(PLACES_URL, placesCsv());
	const early = page.locator('link[rel="preconnect"]');
	await page.goto("/");
	await expect(early).toHaveCount(0);
	await page.goto(PLACES);
	await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
	await expect(early).toHaveCount(1);
	await expect(early).toHaveAttribute("href", "https://example.com");
});

test("nothing is wider than a phone", async ({ page, web }) => {
	web.put(PLACES_URL, placesCsv());
	await page.setViewportSize({ width: 360, height: 740 });
	for (const address of ["/", "/docs", "/docs/writing-links", PLACES, `${PLACES}#L1-open`]) {
		await page.goto(address);
		if (address.startsWith(PLACES)) {
			await expect(summaryOf(page)).toHaveText("300 rows, 5 columns");
		}
		const extra = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		expect(extra, address).toBe(0);
	}
});
