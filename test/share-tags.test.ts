import { describe, expect, it } from "vitest";
import docs from "../docs.html?raw";
import { addShareTags, SHARE_IMAGE } from "../docs/share-tags.ts";
import home from "../home.html?raw";
import file from "../index.html?raw";

const others = import.meta.glob<string>("../docs/*.html", {
	query: "?raw",
	import: "default",
	eager: true,
});
const pages = Object.entries({ home, file, docs, ...others });
const images = import.meta.glob("../public/*.png", { query: "?url" });

function tagsOf(html: string): Map<string, string> {
	const tags = addShareTags(html).matchAll(/<meta property="([^"]+)" content="([^"]*)" \/>/gu);
	return new Map([...tags].map(([, name = "", content = ""]) => [name, content]));
}

describe("the tags for shared links", () => {
	it.each(pages)("are on %s, with its own words", (_name, html) => {
		const tags = tagsOf(html);
		const title = tags.get("og:title") ?? "";
		const description = tags.get("og:description") ?? "";
		expect(title).not.toBe("");
		expect(html).toContain(`<title>${title}</title>`);
		expect(description).not.toBe("");
		expect(html).toContain(`content="${description}"`);
	});

	it("name a picture that is there", () => {
		expect(images).toHaveProperty([`../public/${SHARE_IMAGE.file}`]);
		expect(tagsOf(home).get("og:image")).toBe(`https://flatdata.app/${SHARE_IMAGE.file}`);
	});

	it("describe the same files on the home page and on a file's page", () => {
		expect(tagsOf(file).get("og:description")).toBe(tagsOf(home).get("og:description"));
	});
});
