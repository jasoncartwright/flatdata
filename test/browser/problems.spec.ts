import { COUNTER, expect, PLACES, PLACES_URL, summaryOf, test } from "./site.ts";

const RAW = "https://raw.githubusercontent.com/a/b/HEAD/x.csv";
const API = "https://api.github.com/repos/a/b";
const TOKEN = "not-a-real-token";

test.describe("when a file won't open, the page says", () => {
	test("that it isn't there", async ({ page }) => {
		await page.goto(PLACES);
		await expect(page.getByRole("heading", { name: "File not found" })).toBeVisible();
		await expect(page.getByRole("link", { name: "View on example.com" }).last()).toHaveAttribute(
			"href",
			PLACES_URL,
		);
	});

	test("that its site doesn't allow it", async ({ page, web }) => {
		web.put(PLACES_URL, { isBlocked: true });
		await page.goto(PLACES);
		await expect(
			page.getByRole("heading", { name: "Couldn't read the file from example.com" }),
		).toBeVisible();
	});

	test("that it is a web page", async ({ page, web }) => {
		web.put(PLACES_URL, "<!doctype html><title>Sign in</title>");
		await page.goto(PLACES);
		await expect(page.getByRole("heading", { name: "That's a web page" })).toBeVisible();
	});

	test("where it is broken, and opens it once it is mended", async ({ page, web }) => {
		web.put("https://example.com/x.yaml", "a: 1\nb: 'open");
		await page.goto("/example.com/x.yaml");
		await expect(page.getByRole("heading", { name: "File can't be read" })).toBeVisible();
		await expect(page.getByText("A quote isn't closed on line 2")).toBeVisible();
		web.put("https://example.com/x.yaml", "- a: 1\n- a: 2");
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(summaryOf(page)).toHaveText("2 rows, 1 column");
	});

	test("that the address makes no sense", async ({ page }) => {
		await page.goto("/github.com");
		await expect(page.getByRole("heading", { name: "Address not recognised" })).toBeVisible();
		await page.getByRole("link", { name: "Open something else" }).click();
		await expect(page.getByRole("textbox", { name: "flatdata.app/" })).toBeVisible();
	});
});

test("a private file opens with a token, which only its own site gets", async ({ page, web }) => {
	await page.goto("/github.com/a/b/x.csv");
	await expect(page.getByRole("heading", { name: "Repository not found" })).toBeVisible();
	expect(web.asked).toContain(COUNTER);

	await page.getByRole("button", { name: "Use an access token" }).click();
	const dialog = page.getByRole("dialog", { name: "Open private files from GitHub" });
	await dialog.getByLabel("Access token").fill("no");
	await dialog.getByRole("button", { name: "Save token" }).click();
	await expect(dialog.getByRole("alert")).toContainText("That doesn't look like a token");

	web.put(`${API}/contents/x.csv`, "secret\n1");
	web.asked.length = 0;
	await dialog.getByLabel("Access token").fill(TOKEN);
	await dialog.getByRole("button", { name: "Save token" }).click();
	await expect(summaryOf(page)).toHaveText("1 row, 1 column");
	expect([...web.tokens]).toEqual([[`${API}/contents/x.csv`, `Bearer ${TOKEN}`]]);
	expect(web.asked).toContain(RAW);
	// No other site's code runs beside a token.
	expect(web.asked).not.toContain(COUNTER);

	await page.getByRole("button", { name: "Token in use" }).click();
	await page.getByRole("button", { name: "Remove token" }).click();
	await expect(page.getByRole("heading", { name: "Repository not found" })).toBeVisible();
});
