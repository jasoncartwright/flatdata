import { h } from "./dom.ts";

/** A link that only shows when someone tabs to it, to get past what is in between. */
export function skipLink(label: string, id: string, go: () => void): HTMLAnchorElement {
	const link = h("a", { class: "button skip-link", href: `#${id}` }, label);
	link.addEventListener("click", (event) => {
		// Following it would take the place of the row in the address.
		event.preventDefault();
		go();
	});
	return link;
}
