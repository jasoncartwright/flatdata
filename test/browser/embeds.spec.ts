import {
	COUNTER,
	expect,
	expectColumn,
	heading,
	PLACES,
	PLACES_URL,
	placesCsv,
	summaryOf,
	test,
} from "./site.ts";

const BLOG = "http://blog.test/";

test.beforeEach(({ web }) => {
	web.put(PLACES_URL, placesCsv());
});

test.describe("an embed", () => {
	test("shows only the columns it is given, and links to what is on show", async ({
		page,
		web,
	}) => {
		await page.goto(`/embed${PLACES}?columns=name,people`);
		await expect(page.locator(".column-name")).toHaveText(["name", "people"]);
		await heading(page, "people").click();
		await heading(page, "people").click();
		await expectColumn(page, 1, ["Place 300"]);
		await expect(page.getByRole("link", { name: "Open in Flat Data" })).toHaveAttribute(
			"href",
			`${PLACES}?sort=people%2Cdesc`,
		);
		expect(web.asked).not.toContain(COUNTER);
		// Otherwise Back would undo things here in place of leaving the page around it.
		expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(2);
	});

	test("works inside another site's page, where the rest of the site doesn't", async ({
		page,
		web,
		baseURL,
	}) => {
		await page.route(BLOG, async (route) => {
			const frames = [`/embed${PLACES}`, PLACES].map(
				(path) => `<iframe src="${baseURL ?? ""}${path}" width="900" height="400"></iframe>`,
			);
			await route.fulfill({ contentType: "text/html", body: `<!doctype html>${frames.join("")}` });
		});
		// Firefox never finishes loading a page with a frame that it kept out.
		await page.goto(BLOG, { waitUntil: "commit" });
		const embed = page.frameLocator("iframe").first();
		await expect(embed.locator(".summary")).toHaveText("300 rows, 5 columns");
		// Browsers say that they kept the other one out, and that should be all they say.
		await expect.poll(() => web.problems).toEqual([expect.stringContaining("frame-ancestors")]);
		web.problems.length = 0;
	});

	test("never uses an access token", async ({ page, web }) => {
		const file = "https://raw.githubusercontent.com/a/b/HEAD/x.csv";
		await page.goto("/");
		await page.evaluate(() => {
			localStorage.setItem("token:github.com", "not-a-real-token");
		});
		await page.goto("/embed/github.com/a/b/x.csv");
		await expect(page.getByRole("heading", { name: "File not found" })).toBeVisible();
		expect(web.asked).toContain(file);
		expect([...web.tokens]).toEqual([]);
	});

	test("is set up in a window that gives the code for it", async ({ page }) => {
		await page.goto(`${PLACES}?q=bath`);
		await page.getByRole("button", { name: "Share" }).click();
		await page.getByRole("button", { name: /^Embed/u }).click();
		const dialog = page.getByRole("dialog", { name: "Embed" });
		const code = dialog.getByRole("textbox", { name: "Paste it into your page's HTML" });
		await expect(code).toHaveValue(
			`<iframe src="https://flatdata.app/embed${PLACES}?q=bath" title="places.csv" width="100%" height="420" loading="lazy" style="border:0"></iframe>`,
		);
		await expect(dialog.frameLocator("iframe").locator(".summary")).toHaveText("22 of 300 rows");
		await dialog.getByText("All 5").click();
		await dialog.getByRole("checkbox", { name: "opened" }).uncheck();
		await expect(code).toHaveValue(/\/embed\/example\.com\/places\.csv\?q=bath&amp;columns=/u);
		await dialog.getByRole("radio", { name: "Badge" }).check();
		await expect(dialog.getByRole("textbox", { name: "For a README" })).toHaveValue(
			`[![Open in Flat Data](https://flatdata.app/badge.svg)](https://flatdata.app${PLACES}?q=bath)`,
		);
		await dialog.getByRole("button", { name: "Close" }).click();
		await expect(dialog).toBeHidden();
		await expect(summaryOf(page)).toHaveText("22 of 300 rows");
	});

	test("has a window that Escape closes, though the preview could take the focus", async ({
		page,
	}) => {
		await page.goto(PLACES);
		await page.getByRole("button", { name: "Share" }).click();
		await page.getByRole("button", { name: /^Embed/u }).click();
		const dialog = page.getByRole("dialog", { name: "Embed" });
		await expect(dialog.frameLocator("iframe").locator(".summary")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
	});

	test("starts with the columns that are on show", async ({ page }) => {
		await page.goto(`${PLACES}?showColumns=name,town`);
		await page.getByRole("button", { name: "Share" }).click();
		await page.getByRole("button", { name: /^Embed/u }).click();
		await expect(page.getByRole("textbox", { name: "Paste it into your page's HTML" })).toHaveValue(
			/\/embed\/example\.com\/places\.csv\?columns=name,town"/u,
		);
	});
});
