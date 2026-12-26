/** The docs were once a single page at /docs. This sends links to its sections to where they are now. */

const MOVED: Record<string, Array<string>> = {
	"opening-files": [
		"open",
		"formats",
		"limits",
		"sources",
		"any-website",
		"github",
		"gists",
		"gitlab",
		"codeberg",
		"bitbucket",
		"hugging-face",
		"google-sheets",
		"private",
	],
	"using-the-table": [
		"table",
		"search",
		"filter",
		"sort",
		"pin",
		"summary",
		"row",
		"tabs",
		"download",
	],
	"tracking-changes": ["versions", "earlier", "compare", "history"],
	"writing-links": ["links", "parameters", "write-filters", "row-links", "own-query", "flatgithub"],
	"fixing-problems": ["problems"],
	privacy: ["privacy"],
};

/** These began what is now a page, so they go to the top of it. */
const WHOLE_PAGES = new Set(["open", "table", "versions", "links", "problems", "privacy"]);

export function movedTo(pathname: string, hash: string): string | undefined {
	const id = hash.slice(1);
	const page = pathname === "/docs" && Object.keys(MOVED).find((name) => MOVED[name]?.includes(id));
	return page ? `/docs/${page}${WHOLE_PAGES.has(id) ? "" : hash}` : undefined;
}
