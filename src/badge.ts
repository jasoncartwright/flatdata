/** The "Open in Flat Data" badge, for people to put in a README or on a web page. */

const SITE = "https://flatdata.app";
const IMAGE = `${SITE}/badge.svg`;
const NAME = "Open in Flat Data";

/** Brackets and quotes would end the link early, and pipes would split a Markdown table's cell. */
function safeLink(address: string): string {
	return (SITE + address).replaceAll(
		/[()<>"'|\\\s]/gu,
		(character) => `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
	);
}

/** Markdown for a badge that opens an address on this site, such as "/example.com/data.csv". */
export function badgeMarkdown(address: string): string {
	return `[![${NAME}](${IMAGE})](${safeLink(address)})`;
}

/** The same badge as HTML. */
export function badgeHtml(address: string): string {
	const link = safeLink(address).replaceAll("&", "&amp;");
	return `<a href="${link}"><img src="${IMAGE}" alt="${NAME}"></a>`;
}
