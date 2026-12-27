/** Tells which values are web addresses, and which of those are pictures. */
const LINK = /^https?:\/\/\S+$/iu;
const PICTURE = /\.(?:apng|avif|bmp|gif|ico|jfif|jpe?g|png|svg|webp)(?![\w.-])/iu;

export function isLink(text: string): boolean {
	return LINK.test(text);
}

/** Whether an address says that it is a picture. Many pictures have addresses that don't. */
export function isPictureLink(text: string): boolean {
	if (!isLink(text) || !URL.canParse(text)) {
		return false;
	}
	const { pathname, search } = new URL(text);
	return PICTURE.test(pathname + search);
}

/** Where to load a picture from. A secure page can't show one that isn't. */
export function pictureSource(link: string): string {
	return link.replace(/^http:/iu, "https:");
}
