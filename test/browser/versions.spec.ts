import type { Page } from "@playwright/test";
import type { Web } from "./site.ts";
import { expect, expectNoFaults, rowAt, shownAddress, summaryOf, test } from "./site.ts";

const FILE = "/github.com/a/b/x.csv";
const [NEW, MIDDLE, OLD] = ["c", "b", "a"].map((letter) => letter.repeat(40));
const COMMITS = "https://api.github.com/repos/a/b/commits?path=x.csv";
const CONTENTS = [
	{
		id: NEW,
		date: "2026-03-03T10:00:00Z",
		csv: "id,name,price\n1,Apple,12\n3,Cherry,30\n4,Damson,40",
	},
	{
		id: MIDDLE,
		date: "2026-03-02T10:00:00Z",
		csv: "id,name,price\n1,Apple,10\n2,Banana,20\n3,Cherry,30",
	},
	{ id: OLD, date: "2026-03-01T10:00:00Z", csv: "id,name,price\n1,Apple,10\n2,Banana,20" },
];

function putVersions(web: Web): void {
	const list = CONTENTS.map(({ id, date }) => ({
		sha: id,
		commit: { message: `Data for ${date}`, committer: { date } },
	}));
	for (const { id, csv } of CONTENTS) {
		web.put(`https://raw.githubusercontent.com/a/b/${id ?? ""}/x.csv`, csv);
	}
	web.put("https://raw.githubusercontent.com/a/b/HEAD/x.csv", CONTENTS[0]?.csv ?? "");
	web.put(`${COMMITS}&per_page=100&page=1`, JSON.stringify(list));
	web.put(`${COMMITS}&per_page=2`, JSON.stringify(list.slice(0, 2)));
	for (const [index, { id }] of CONTENTS.entries()) {
		web.put(`${COMMITS}&per_page=2&sha=${id ?? ""}`, JSON.stringify(list.slice(index, index + 2)));
	}
}

async function expectKinds(page: Page, kinds: Array<string>): Promise<void> {
	for (const [index, kind] of kinds.entries()) {
		await expect(rowAt(page, index + 1)).toHaveClass(new RegExp(`is-${kind}`, "u"));
	}
}

test.beforeEach(({ web }) => {
	putVersions(web);
});

test.describe("comparing versions", () => {
	test("marks each row that was added, removed or changed", async ({ page }) => {
		await page.goto(`${FILE}?compare=previous`);
		const changes = page.getByRole("region", { name: "Changes" });
		await expect(changes.locator(".chip")).toHaveText(["1 added", "1 removed", "1 changed"]);
		await expect(changes).toContainText("Since 2 Mar 2026, 10:00");
		await expectKinds(page, ["changed", "removed"]);
		await expect(rowAt(page, 1).locator("del")).toHaveText("10");
		await expectNoFaults(page, "comparison");

		await changes.getByRole("button", { name: "1 added" }).click();
		await expect(summaryOf(page)).toHaveText("1 of 4 rows");
		await expect(rowAt(page, 1)).toContainText("Damson");
		expect(shownAddress(page)).toBe(`${FILE}?compare=previous&changes=added`);
	});

	test("steps through the changes, and round to the first again", async ({ page }) => {
		await page.goto(`${FILE}?compare=previous`);
		const next = page.getByRole("button", { name: "Next change" });
		// It opens at the first change.
		await expect(rowAt(page, 1)).toHaveClass(/is-active/u);
		await next.click();
		await expect(rowAt(page, 2)).toHaveClass(/is-active/u);
		await next.click();
		await expect(rowAt(page, 4)).toHaveClass(/is-active/u);
		await next.click();
		await expect(rowAt(page, 1)).toHaveClass(/is-active/u);
	});

	test("matches rows by another column when asked", async ({ page }) => {
		await page.goto(`${FILE}?compare=previous`);
		await page.getByRole("combobox", { name: /Rows matched by/u }).selectOption("price");
		await expect(page.locator(".changes .chip")).toHaveText(["2 added", "2 removed", "0 changed"]);
		expect(shownAddress(page)).toBe(`${FILE}?compare=previous&matchBy=price`);
	});

	test("says when there is nothing before the first version", async ({ page }) => {
		await page.goto(`${FILE}?sha=${OLD ?? ""}&compare=previous`);
		await expect(page.getByText("This is the file's first version")).toBeVisible();
		await expect(summaryOf(page)).toHaveText("2 rows");
	});

	test("starts from the menu and stops again", async ({ page }) => {
		await page.goto(FILE);
		await page.getByRole("button", { name: "Compare: Compare" }).click();
		await page.getByRole("option", { name: /Previous version/u }).click();
		await expect(page.locator(".changes .chip")).toHaveText(["1 added", "1 removed", "1 changed"]);
		await page.locator(".changes").getByRole("button", { name: "Stop comparing" }).click();
		await expect(summaryOf(page)).toHaveText("3 rows");
		expect(shownAddress(page)).toBe(FILE);
	});
});

test.describe("versions", () => {
	test("are listed with what each one changed", async ({ page, web }) => {
		await page.goto(FILE);
		await expect(summaryOf(page)).toHaveText("3 rows");
		// Sites limit how many lists they give, so none are asked for until someone opens one.
		expect(web.asked.filter((url) => url.startsWith("https://api."))).toEqual([]);
		await page.getByRole("button", { name: /^Version:/u }).click();
		const options = page.getByRole("listbox", { name: "Versions" }).getByRole("option");
		await expect(options).toHaveCount(3);
		await expect(options.nth(0)).toHaveAccessibleName(/1 added, 1 removed, 1 changed in price/u);
		await expect(options.nth(1)).toHaveAccessibleName(/1 added/u);
		// Counts such as +1 are read out in words.
		await expectNoFaults(page, "list of versions", ["label-content-name-mismatch"]);
		await expect(options.nth(2)).toHaveAccessibleName(/First version/u);

		await options.nth(1).click();
		await expect(page.getByText("Version from 2 Mar 2026, 10:00")).toBeVisible();
		await expect(rowAt(page, 2)).toContainText("Banana");
		expect(shownAddress(page)).toBe(`${FILE}?sha=${MIDDLE ?? ""}`);
	});

	test("can be chosen on a phone, from the menu", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 700 });
		await page.goto(FILE);
		const picker = page.getByRole("button", { name: /^Version:/u });
		await expect(picker).toBeHidden();
		await page.getByRole("button", { name: "More" }).click();
		await page.getByRole("button", { name: "Version Latest version" }).click();
		const options = page.getByRole("listbox", { name: "Versions" }).getByRole("option");
		await options.nth(1).click();
		await expect(page.getByText("Version from 2 Mar 2026, 10:00")).toBeVisible();
		// It isn't the latest, so the page says so without opening the menu.
		await expect(picker).toBeVisible();
	});

	test("can be followed back for one row", async ({ page }) => {
		await page.goto(`${FILE}#L1-open`);
		await page.getByRole("button", { name: "Row history" }).click();
		const changes = page.locator(".timeline > li");
		await expect(changes).toHaveCount(2);
		await expect(changes.nth(0)).toContainText("price");
		await expect(changes.nth(0).locator("del")).toHaveText("10");
		await expect(changes.nth(1)).toContainText("already in the first version of this file");
		await page.getByRole("button", { name: "Back to row" }).click();
		await expect(page.getByRole("button", { name: "Row history" })).toBeVisible();
	});
});

test("a repository lists its data files, and opens the only one", async ({ page, web }) => {
	const tree = "https://api.github.com/repos/a/b/git/trees/HEAD?recursive=1";
	const files = [
		{ path: "data/deep.json", type: "blob", size: 2048 },
		{ path: "x.csv", type: "blob", size: 60 },
		{ path: "README.md", type: "blob", size: 9 },
	];
	web.put(tree, JSON.stringify({ tree: files, truncated: false }));
	await page.goto("/github.com/a/b");
	await expect(page.getByRole("heading", { name: "2 data files" })).toBeVisible();
	await expect(page.locator(".files a")).toHaveText(["x.csv", "data/deep.json"]);
	await page.getByRole("link", { name: "x.csv" }).click();
	await expect(summaryOf(page)).toHaveText("3 rows");

	web.put(tree, JSON.stringify({ tree: files.slice(1), truncated: false }));
	await page.evaluate(() => {
		sessionStorage.clear();
	});
	await page.goto("/github.com/a/b");
	await expect(page).toHaveURL(new RegExp(`${FILE}$`, "u"));
	await expect(summaryOf(page)).toHaveText("3 rows");
});
