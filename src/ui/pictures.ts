/** Pictures that the addresses in a file lead to. They come straight from the sites they are on. */
import { isLink, pictureSource } from "../data/links.ts";
import { h, linked } from "./dom.ts";

/** Addresses with no picture to show, so that they aren't asked for again. */
const failed = new Set<string>();

/** Makes a picture, unless its address is known not to have one. */
export function picture(link: string, onFail: () => void): HTMLImageElement | undefined {
	const src = pictureSource(link);
	if (failed.has(src)) {
		return undefined;
	}
	// The picture's site has no need to know which file is open.
	const image = h("img", {
		class: "picture",
		alt: link,
		loading: "lazy",
		referrerpolicy: "no-referrer",
	});
	image.addEventListener("error", () => {
		failed.add(src);
		onFail();
	});
	image.src = src;
	return image;
}

/** A small picture that links to the whole one, or just the link if there is no picture. */
export function thumbnail(text: string, search?: string): Node {
	const link = linked(text, search, true);
	if (!isLink(text) || !(link instanceof HTMLElement)) {
		return link;
	}
	const words = [...link.childNodes];
	const image = picture(text, () => {
		link.replaceChildren(...words);
	});
	if (image) {
		link.title = text;
		link.replaceChildren(image);
	}
	return link;
}

/** Stops loading any pictures that are no longer wanted. */
export function stopPictures(element: Element): void {
	for (const image of element.querySelectorAll("img")) {
		if (!image.complete) {
			image.removeAttribute("src");
		}
	}
}
