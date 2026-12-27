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
	document.body.append(element);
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

/** Closes any menu that is open, as when what it was about has changed. */
export function closeMenus(): void {
	for (const menu of document.querySelectorAll<HTMLElement>(".menu:popover-open")) {
		menu.hidePopover();
	}
}

/** What a menu opens beside when its own button isn't on show, as on a phone. */
const standIns = new WeakMap<HTMLElement, HTMLElement>();

export function setStandIn(button: HTMLElement, standIn: HTMLElement): void {
	standIns.set(button, standIn);
}

export function menuButton(
	button: HTMLButtonElement,
	label: string,
	fill: (close: () => void) => Array<Node>,
): HTMLButtonElement {
	let menu: Menu | undefined;
	button.setAttribute("aria-haspopup", "dialog");
	button.setAttribute("aria-expanded", "false");
	const close = (): void => {
		menu?.close();
	};
	const open = (): void => {
		menu = openMenu({ role: "dialog", "aria-label": label }, fill(close), () => {
			menu = undefined;
			button.setAttribute("aria-expanded", "false");
		});
		button.setAttribute("aria-expanded", "true");
		const isOnShow = button.getClientRects().length > 0;
		const beside = isOnShow ? button : (standIns.get(button) ?? button);
		menu.place(beside.getBoundingClientRect());
		menu.element.querySelector<HTMLElement>("input, button, a")?.focus();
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
