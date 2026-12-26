/**
 * What every docs page shares: the header, the list of pages on the left and the list of headings
 * on the right. It is added to the pages' HTML when the site is built, so they work as plain HTML.
 */

export const DOCS_PAGES = [
	{ path: "/docs/opening-files", title: "Opening files" },
	{ path: "/docs/using-the-table", title: "Using the table" },
	{ path: "/docs/tracking-changes", title: "Tracking changes" },
	{ path: "/docs/writing-links", title: "Writing links" },
	{ path: "/docs/fixing-problems", title: "When a file won't open" },
	{ path: "/docs/privacy", title: "Privacy" },
];

const HEADING = /<h(?<level>[23]) id="(?<id>[^"]+)"\s*>(?<text>[^<]+)<\/h/gu;

function pagesNav(current: string): string {
	const links = [{ path: "/docs", title: "Overview" }, ...DOCS_PAGES].map(({ path, title }) => {
		const mark = path === current ? ' aria-current="page"' : "";
		return `<li><a href="${path}"${mark}>${title}</a></li>`;
	});
	return `<header class="bar docs-bar">
	<a class="brand" href="/">Flat Data</a>
	<a class="repo" href="/docs">Docs</a>
	<a class="source" href="https://github.com/jasoncartwright/flatdata">GitHub</a>
</header>
<nav class="docs-pages" aria-label="Docs"><ul>${links.join("")}</ul></nav>`;
}

function contentsNav(html: string): string {
	const links = Array.from(html.matchAll(HEADING), ({ groups }) => {
		const { level = "", id = "", text = "" } = groups ?? {};
		const title = text.replaceAll(/\s+/gu, " ").trim();
		return `<li${level === "3" ? ' class="is-inner"' : ""}><a href="#${id}">${title}</a></li>`;
	});
	return links.length === 0
		? ""
		: `<nav class="docs-contents" aria-labelledby="contents"><p id="contents">On this page</p><ul>${links.join("")}</ul></nav>`;
}

/** Fills in the two places that each page leaves for its lists. Other pages are left alone. */
export function addDocsLayout(html: string, file: string): string {
	return html
		.replace("<!-- docs-pages -->", () => pagesNav(file.replace(/\.html$/u, "")))
		.replace("<!-- docs-contents -->", () => contentsNav(html));
}
