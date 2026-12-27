import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import type { Web } from "./site.ts";
import { expect, expectNoFaults, expectColumn, heading, rowAt, summaryOf, test } from "./site.ts";

const PICTURE = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

test("opens a gzipped file", async ({ page, web }) => {
	web.put("https://example.com/x.jsonl.gz", {
		body: gzipSync('{"a":1,"b":"x"}\n{"a":2,"b":"y"}\n'),
	});
	await page.goto("/example.com/x.jsonl.gz");
	await expect(summaryOf(page)).toHaveText("2 rows");
	await expectColumn(page, 2, ["x", "y"]);
});

test("opens a Parquet file, with code that is only loaded for them", async ({ page, web }) => {
	const body = await readFile(new URL("../files/zstd.parquet", import.meta.url));
	web.put("https://example.com/x.parquet", { body });
	await page.goto("/example.com/x.parquet");
	await expect(summaryOf(page)).toHaveText("200 rows");
});

test("shows links as pictures, and those that fail as links", async ({ page, web }) => {
	web.put("https://example.com/x.csv", {
		body: "name,photo\nGood,https://img.example/good.png\nBad,https://img.example/bad.png",
	});
	web.put("https://img.example/good.png", {
		body: PICTURE,
		headers: { "content-type": "image/png" },
	});
	await page.goto("/example.com/x.csv");
	await heading(page, "photo").click();
	await page.getByRole("button", { name: "Show pictures" }).click();
	const picture = rowAt(page, 1).getByRole("img", { name: "https://img.example/good.png" });
	await expect(picture).toBeVisible();
	await expect
		.poll(async () => await picture.evaluate((image: HTMLImageElement) => image.naturalWidth))
		.toBe(1);
	await expect(rowAt(page, 2).getByRole("img")).toHaveCount(0);
	await expect(
		rowAt(page, 2).getByRole("link", { name: "https://img.example/bad.png" }),
	).toBeVisible();
	await expect(page).toHaveURL(/\?pictures=photo$/u);
});

test.describe("the map", () => {
	const STYLE = "https://maptiles.opencommons.uk/styles/bright";

	function putStops(web: Web): void {
		web.put(
			"https://example.com/stops.csv",
			"name,lat,lng\nMiddle,51.5,-0.12\nNowhere,,\nEast,51.5,0.5\nWest,51.5,-0.74",
		);
		web.put(STYLE, {
			body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
			headers: { "content-type": "application/json" },
		});
	}

	test("opens beside the table, and says what a row is", async ({ page, web }) => {
		putStops(web);
		await page.goto("/example.com/stops.csv");
		const button = page.getByRole("button", { name: "Map", exact: true });
		await expect(summaryOf(page)).toHaveText("4 rows");
		expect(web.asked).not.toContain(STYLE);
		await button.click();
		await expect(button).toHaveAttribute("aria-pressed", "true");
		const map = page.getByRole("region", { name: "Map of these rows" });
		await expect(map.getByText("1 row has no location")).toBeVisible();
		await expect(map.getByRole("button", { name: "lat, lng" })).toBeVisible();
		// Says that it is loading, or why it can't.
		await expect(map.locator(".map-notice")).toHaveText("");
		await expectNoFaults(page, "map");

		// The first row is half way between the other two, so it is in the middle.
		const canvas = map.locator("canvas");
		await expect
			.poll(async () => {
				await canvas.click();
				return await map.locator(".map-card strong").allTextContents();
			})
			.toEqual(["Middle"]);
		await expect(rowAt(page, 1)).toHaveClass(/is-active/u);
		await map.getByRole("button", { name: "See the whole row" }).click();
		await expect(page.getByRole("dialog", { name: "Middle" })).toBeVisible();
	});

	test("leaves the table working when it can't load", async ({ page, web }) => {
		putStops(web);
		web.put(STYLE, { status: 500 });
		await page.goto("/example.com/stops.csv?map=");
		await expect(
			page.getByText("The map couldn't be loaded. The table still works."),
		).toBeVisible();
		await expect(rowAt(page, 1)).toContainText("Middle");
	});

	test("says so when the browser can't draw it", async ({ page, web }) => {
		putStops(web);
		await page.addInitScript(() => {
			HTMLCanvasElement.prototype.getContext = () => null;
		});
		await page.goto("/example.com/stops.csv?map=");
		await expect(
			page.getByText("This browser can't show the map, as it needs WebGL."),
		).toBeVisible();
		await expect(rowAt(page, 1)).toContainText("Middle");
	});

	test("isn't offered for files without locations", async ({ page, web }) => {
		web.put("https://example.com/x.csv", "a,b\n1,2");
		await page.goto("/example.com/x.csv");
		await expect(summaryOf(page)).toHaveText("1 row");
		await expect(page.getByRole("button", { name: "Map", exact: true })).toBeHidden();
	});
});
