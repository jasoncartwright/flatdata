import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import type { Web } from "./site.ts";
import { zip } from "../make-zip.ts";
import {
	expect,
	expectNoFaults,
	expectColumn,
	heading,
	rowAt,
	shownAddress,
	summaryOf,
	test,
} from "./site.ts";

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

function openDocumentRow(cells: Array<string>): string {
	const inside = cells.map(
		(cell) => `<table:table-cell><text:p>${cell}</text:p></table:table-cell>`,
	);
	return `<table:table-row>${inside.join("")}</table:table-row>`;
}

test("opens an OpenDocument spreadsheet at its table", async ({ page, web }) => {
	const rows = [["Homes in 2024"], ["Town", "Band"], ["Leeds", "A"], ["York", "B"], ["Hull", "C"]];
	const body = await zip({
		"META-INF/manifest.xml": "<manifest:manifest/>",
		"content.xml": `<office:spreadsheet><table:table table:name="Data">${rows.map(openDocumentRow).join("")}</table:table></office:spreadsheet>`,
	});
	web.put("https://example.com/x.ods", { body: Buffer.from(body) });
	await page.goto("/example.com/x.ods");
	await expect(summaryOf(page)).toHaveText("3 rows");
	await expect(page.getByTitle("Homes in 2024")).toBeVisible();
	await expectColumn(page, 1, ["Leeds", "York", "Hull"]);
});

test("finds the headings of a CSV file below its title", async ({ page, web }) => {
	web.put("https://example.com/x.csv", {
		body: "Homes in 2024,,\nSource: a survey,,\nTown,Band,Homes\nLeeds,A,10\nYork,B,20\nHull,C,30",
	});
	await page.goto("/example.com/x.csv");
	await expect(summaryOf(page)).toHaveText("3 rows");
	await expect(heading(page, "Town")).toBeVisible();
	await expectColumn(page, 1, ["Leeds", "York", "Hull"]);
	await page.getByRole("button", { name: "Notes" }).click();
	await expect(page.getByText("Source: a survey")).toBeVisible();
	await expectNoFaults(page, "a CSV file's notes");
	await page.getByRole("button", { name: "Show whole file" }).click();
	await expect(summaryOf(page)).toHaveText("6 rows");
	await expect(page).toHaveURL(/\?wholeSheet=true$/u);
	await page.getByRole("button", { name: "Show only the table" }).click();
	await expect(summaryOf(page)).toHaveText("3 rows");
});

function markAt(name: string, lng: number): string {
	return `<Placemark><name>${name}</name><Point><coordinates>${String(lng)},51.5,0</coordinates></Point></Placemark>`;
}

test("opens a GPX file on the points of its track", async ({ page, web }) => {
	const points = [60, 90, 120].map(
		(hr) => `<trkpt lat="51.5" lon="0.1"><extensions><hr>${String(hr)}</hr></extensions></trkpt>`,
	);
	web.put(
		"https://example.com/x.gpx",
		`<gpx><trk><name>Run</name><trkseg>${points.join("")}</trkseg></trk></gpx>`,
	);
	await page.goto("/example.com/x.gpx");
	await expect(summaryOf(page)).toHaveText("3 rows");
	await expectColumn(page, 3, ["60", "90", "120"]);
	await page.getByRole("button", { name: "Tracks" }).click();
	await expect(summaryOf(page)).toHaveText("1 row");
	expect(shownAddress(page)).toBe("/example.com/x.gpx?tab=Tracks");
	await expectColumn(page, 1, ["Run"]);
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

	test("shows the places in a KMZ file", async ({ page, web }) => {
		putStops(web);
		const xml = `<kml>${markAt("Middle", 0)}${markAt("East", 1)}${markAt("West", -1)}</kml>`;
		web.put("https://example.com/x.kmz", { body: Buffer.from(await zip({ "doc.kml": xml })) });
		await page.goto("/example.com/x.kmz?map=");
		await expect(summaryOf(page)).toHaveText("3 rows");
		const map = page.getByRole("region", { name: "Map of these rows" });
		await expect(map.getByRole("button", { name: "latitude, longitude" })).toBeVisible();
		await expect(map.locator(".map-notice")).toHaveText("");
		await expect
			.poll(async () => {
				await map.locator("canvas").click();
				return await map.locator(".map-card strong").allTextContents();
			})
			.toEqual(["Middle"]);
	});

	test("isn't offered for files without locations", async ({ page, web }) => {
		web.put("https://example.com/x.csv", "a,b\n1,2");
		await page.goto("/example.com/x.csv");
		await expect(summaryOf(page)).toHaveText("1 row");
		await expect(page.getByRole("button", { name: "Map", exact: true })).toBeHidden();
	});
});

test.describe("zip files", () => {
	const FEED = "https://example.com/feed.zip";

	async function putFeed(web: Web): Promise<void> {
		const body = Buffer.from(
			await zip({
				"stops.txt": "name,lat,lng\nMiddle,51.5,-0.12\nEast,51.5,0.5",
				"routes.txt": "route,kind\n1,Bus\n2,Tram\n3,Bus",
				"readme.txt": "Hello",
			}),
		);
		web.put(FEED, { body });
	}

	test("open at the only file in them", async ({ page, web }) => {
		web.put(FEED, { body: Buffer.from(await zip({ "a/x.csv": "a,b\n1,2\n3,4" })) });
		await page.goto("/example.com/feed.zip");
		await expect(summaryOf(page)).toHaveText("2 rows");
		expect(shownAddress(page)).toBe("/example.com/feed.zip");
	});

	test("list their files, and keep the choice in the link", async ({ page, web }) => {
		await putFeed(web);
		await page.goto("/example.com/feed.zip");
		await expect(page.getByRole("heading", { name: "2 data files" })).toBeVisible();
		await expect(page.locator(".files a")).toHaveText(["routes.txt", "stops.txt"]);
		await expectNoFaults(page, "the list of files");
		await page.getByRole("link", { name: "stops.txt" }).click();
		await expect(summaryOf(page)).toHaveText("2 rows");
		expect(shownAddress(page)).toBe("/example.com/feed.zip?zipFile=stops.txt");
		await expect(page).toHaveTitle("stops.txt in feed.zip - Flat Data");

		await page.getByRole("button", { name: "File in the zip file: stops.txt" }).click();
		await expectNoFaults(page, "the menu of files");
		await page.getByRole("option", { name: "routes.txt" }).click();
		await expect(summaryOf(page)).toHaveText("3 rows");
		await heading(page, "kind").click();
		await page.getByRole("button", { name: "Sort A to Z" }).click();
		expect(shownAddress(page)).toBe("/example.com/feed.zip?zipFile=routes.txt&sort=kind,asc");
		expect(web.asked.filter((url) => url === FEED)).toHaveLength(1);

		await page.goBack();
		await page.goBack();
		await expect(summaryOf(page)).toHaveText("2 rows");
		await page.goBack();
		await expect(page.getByRole("heading", { name: "2 data files" })).toBeVisible();
	});

	test("say when the file in a link has gone", async ({ page, web }) => {
		await putFeed(web);
		await page.goto("/example.com/feed.zip?zipFile=trips.txt");
		await expect(page.getByText("trips.txt isn't in this zip file. It has:")).toBeVisible();
		await page.getByRole("link", { name: "routes.txt" }).click();
		await expect(summaryOf(page)).toHaveText("3 rows");
	});

	test("can be embedded once a file is chosen", async ({ page, web }) => {
		await putFeed(web);
		await page.goto("/embed/example.com/feed.zip?zipFile=stops.txt");
		await expect(page.getByText("stops.txt from example.com")).toBeVisible();
		await expect(rowAt(page, 1)).toContainText("Middle");
		await page.goto("/embed/example.com/feed.zip");
		await expect(page.getByText("This zip file holds several files")).toBeVisible();
	});
});
