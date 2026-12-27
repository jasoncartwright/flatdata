/** A small panel that opens beside a button and closes when someone clicks or tabs away. */
import { h } from "./dom.ts";

const EDGE = 8;

export interface Menu {
	element: HTMLElement;
	/** Puts it beside something, under it if there is room. */
	place: (beside: DOMRect) => void;
	close: () => void;
}

/** Opens a panel that closes with a click elsewhere or Escape. It leaves the focus where it was. */
export function openMenu(
	attributes: { role: string; "aria-label": string; id?: string },
	content: Array<Node>,
	onClose: () => void,
	/** Where it goes in the page. In another menu, both can be open at once. */
	parent: Element = document.body,
): Menu {
	const element = h("div", { class: "menu", popover: "auto", ...attributes });
	element.append(...content);
	let isOpen = true;
	element.addEventListener("beforetoggle", (event) => {
		if (event.newState === "closed" && isOpen) {
			isOpen = false;
			onClose();
		}
	});
	element.addEventListener("toggle", (event) => {
		if (event.newState === "closed") {
			element.remove();
		}
	});
	parent.append(element);
	element.showPopover();
	return {
		element,
		place: (beside) => {
			const { width, height } = element.getBoundingClientRect();
			const left = Math.max(EDGE, Math.min(beside.left, innerWidth - width - EDGE));
			const isBelow = beside.bottom + height + EDGE <= innerHeight || beside.top < height + EDGE;
			element.style.left = `${String(left)}px`;
			// A long menu on a short screen covers its button, rather than running off the bottom.
			const lowest = Math.max(EDGE, innerHeight - height - EDGE);
			const top = isBelow ? Math.min(beside.bottom + 4, lowest) : beside.top - height - 4;
			element.style.top = `${String(top)}px`;
		},
		close: () => {
			if (isOpen) {
				element.hidePopover();
			}
		},
	};
}

export function menuButton(
	button: HTMLButtonElement,
	label: string,
	/** Is also given a way to put the menu back beside the button, if that has moved. */
	fill: (close: () => void, place: () => void) => Array<Node>,
): HTMLButtonElement {
	let menu: Menu | undefined;
	button.setAttribute("aria-haspopup", "dialog");
	button.setAttribute("aria-expanded", "false");
	const close = (): void => {
		menu?.close();
	};
	const place = (): void => {
		menu?.place(button.getBoundingClientRect());
	};
	const open = (): void => {
		menu = openMenu({ role: "dialog", "aria-label": label }, fill(close, place), () => {
			menu = undefined;
			button.setAttribute("aria-expanded", "false");
		});
		button.setAttribute("aria-expanded", "true");
		place();
		// On a phone, going straight to a box to type in would cover half the page with a keyboard.
		const isTouch = matchMedia("(hover: none)").matches;
		const wanted = isTouch ? "button:not([hidden]), a" : "input, button, a";
		menu.element.querySelector<HTMLElement>(wanted)?.focus();
	};
	// A click on the button also closes the menu, so remember whether it was open beforehand.
	let wasOpen = false;
	button.addEventListener("pointerdown", () => {
		wasOpen = menu !== undefined;
	});
	button.addEventListener("click", () => {
		if (!wasOpen) {
			open();
		}
		wasOpen = false;
	});
	return button;
}
