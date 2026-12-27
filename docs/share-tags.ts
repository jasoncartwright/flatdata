/**
 * What apps such as Slack and WhatsApp show under a link to this site. They don't run the page's
 * code, so every file gets the same ones. They are worked out from each page's own title and
 * description when the site is built.
 */

/** In public/. Apps want the whole address, a PNG or JPEG, and this shape. */
export const SHARE_IMAGE = { file: "share.png", width: 1200, height: 630 };

const TITLE = /<title>(?<title>[^<]+)<\/title>/u;
const DESCRIPTION = /<meta\s+name="description"\s+content="(?<description>[^"]+)"\s*\/>/u;

/** Adds the tags to a page's HTML. */
export function addShareTags(html: string): string {
	const title = TITLE.exec(html)?.groups?.title ?? "";
	const description = DESCRIPTION.exec(html)?.groups?.description ?? "";
	const tags = {
		"og:site_name": "Flat Data",
		"og:type": "website",
		"og:title": title,
		"og:description": description,
		"og:image": `https://flatdata.app/${SHARE_IMAGE.file}`,
		"og:image:width": String(SHARE_IMAGE.width),
		"og:image:height": String(SHARE_IMAGE.height),
	};
	const lines = Object.entries(tags).map(
		([property, content]) => `<meta property="${property}" content="${content}" />`,
	);
	// The one tag that X needs of its own, to show the picture at full width.
	lines.push('<meta name="twitter:card" content="summary_large_image" />');
	return html.replace("</head>", () => `${lines.map((line) => `\t${line}\n`).join("\t")}\t</head>`);
}
