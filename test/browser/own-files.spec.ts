import type { Locator, Page } from "@playwright/test";
import { zip } from "../make-zip.ts";
import {
	COUNTER,
	expect,
	expectColumn,
	heading,
	placesCsv,
	rowAt,
	summaryOf,
	test,
} from "./site.ts";

const OWN = /\/your_file\/[\da-f]{8}/u;

interface OwnFile<Contents = string> {
	name: string;
	text: Contents;
}

const PLACES_FILE: OwnFile = { name: "my places.csv", text: placesCsv() };

async function choose(
	page: Page,
	button: Locator,
	{ name, text }: OwnFile<string | Buffer>,
): Promise<void> {
	const opening = page.waitForEvent("filechooser");
	await button.click();
	const chooser = await opening;
	await chooser.setFiles({ name, mimeType: "", buffer: Buffer.from(text) });
}

async function openFromHome(page: Page, file: OwnFile<string | Buffer>): Promise<void> {
	await page.goto("/");
	await choose(page, page.getByRole("button", { name: "open a file from your device" }), file);
}

/** Holds a file over the page, or lets go of it. */
async function drag(page: Page, type: "dragover" | "drop", file: OwnFile): Promise<void> {
	const dataTransfer = await page.evaluateHandle(({ name, text }) => {
		const data = new DataTransfer();
		data.items.add(new File([text], name));
		return data;
	}, file);
	await page.dispatchEvent("body", type, { dataTransfer });
}

test("opens a file from the visitor's computer, and sends nothing about it", async ({
	page,
	web,
}) => {
	const sent: Array<string> = [];
	page.on("request", (request) => {
		sent.push(`${request.url()} ${request.headers().referer ?? ""} ${request.postData() ?? ""}`);
	});
	await openFromHome(page, PLACES_FILE);
	await expect(summaryOf(page)).toHaveText("300 rows");
	await expect(page).toHaveTitle("my places.csv - Flat Data");
	await expect(page.locator(".bar")).toHaveText(/^Flat Data\s*my places\.csv$/u, {
		useInnerText: true,
	});
	// Nobody else could open these.
	await expect(page.getByRole("button", { name: "Share" })).toBeHidden();

	await page.getByRole("searchbox", { name: "Search every column" }).fill("Truro");
	await expect(summaryOf(page)).toContainText("21 of 300 rows");
	await expect(page).toHaveURL(/\/your_file\/[\da-f]{8}#\?q=Truro$/u);
	await page.reload();
	await expect(page.getByRole("heading", { name: "Choose the file again" })).toBeVisible();
	expect(sent.join("\n")).not.toMatch(/truro|places/iu);
	expect(web.asked.filter((url) => url !== COUNTER)).toEqual([]);
});

test("keeps the search when the file is chosen again", async ({ page }) => {
	await openFromHome(page, PLACES_FILE);
	await page.getByRole("searchbox", { name: "Search every column" }).fill("Truro");
	await expect(summaryOf(page)).toContainText("21 of 300 rows");
	await page.reload();
	await choose(page, page.getByRole("button", { name: "Choose a file" }), PLACES_FILE);
	await expect(summaryOf(page)).toContainText("21 of 300 rows");
});

test("goes back through rows, sorting and files", async ({ page }) => {
	await openFromHome(page, PLACES_FILE);
	await expect(summaryOf(page)).toHaveText("300 rows");
	await heading(page, "people").click();
	await page.getByRole("button", { name: "Sort highest first" }).click();
	await expectColumn(page, 1, ["Place 300"]);
	await rowAt(page, 1).getByRole("gridcell").nth(1).click();
	await page.getByRole("button", { name: "See the whole row" }).click();
	await expect(page).toHaveURL(/#\?sort=people(?:%2C|,)desc#L1-open$/u);
	await expect(page.getByRole("dialog", { name: "Place 300" })).toBeVisible();
	await page.goBack();
	await expect(page.getByRole("dialog")).toBeHidden();
	await expectColumn(page, 1, ["Place 300"]);
	await page.goBack();
	await expectColumn(page, 1, ["Place 1"]);

	await drag(page, "drop", { name: "other.json", text: '[{"a":1},{"a":2}]' });
	await expect(summaryOf(page)).toHaveText("2 rows, 1 column");
	await page.goBack();
	await expect(summaryOf(page)).toHaveText("300 rows");
	await page.goBack();
	await expect(page.getByRole("heading", { name: "Flat Data" })).toBeVisible();
});

test("keeps the names of files in a zip file to itself", async ({ page }) => {
	const sent: Array<string> = [];
	page.on("request", (request) => {
		sent.push(request.url());
	});
	const files = { "secret/one.csv": "a,b\n1,2", "secret/two.csv": "a,b\n1,2\n3,4" };
	await openFromHome(page, { name: "x.zip", text: Buffer.from(await zip(files)) });
	const link = page.getByRole("link", { name: "secret/two.csv" });
	await expect(link).toHaveAttribute("href", /^\/your_file\/[\da-f]{8}#\?zipFile=/u);
	await link.click();
	await expect(summaryOf(page)).toHaveText("2 rows");
	await page.getByRole("button", { name: "File in the zip file" }).click();
	await page.getByRole("option", { name: "secret/one.csv" }).click();
	await expect(summaryOf(page)).toHaveText("1 row");
	await page.goBack();
	await expect(summaryOf(page)).toHaveText("2 rows");
	await page.goBack();
	await expect(link).toBeVisible();
	expect(sent.join("\n")).not.toContain("secret");
});

test("opens a file dropped on the home page", async ({ page }) => {
	await page.goto("/");
	const root = page.locator("html");
	await drag(page, "dragover", PLACES_FILE);
	await expect(root).toHaveClass(/is-dropping/u);
	// It was taken away again.
	await expect(root).not.toHaveClass(/is-dropping/u);
	await drag(page, "drop", PLACES_FILE);
	await expect(page).toHaveURL(OWN);
	await expect(summaryOf(page)).toHaveText("300 rows");
});

test("says what it can open, and lets someone choose again", async ({ page }) => {
	await openFromHome(page, { name: "holiday.png", text: "\u0089PNG\0\0" });
	await expect(page.getByText("Flat Data opens CSV, TSV,")).toBeVisible();
	await choose(page, page.getByRole("button", { name: "Choose a file" }), PLACES_FILE);
	await expect(summaryOf(page)).toHaveText("300 rows");
});
