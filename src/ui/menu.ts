/** A small panel that opens beside a button and closes when someone clicks or tabs away. */
import { h } from "./dom.ts";

const EDGE = 8;

export function menuButton(
	button: HTMLButtonElement,
	label: string,
	fill: (close: () => void) => Array<Node>,
): HTMLButtonElement {
	let panel: HTMLElement | undefined;
	button.setAttribute("aria-haspopup", "dialog");
	button.setAttribute("aria-expanded", "false");
	const close = (): void => {
		panel?.hidePopover();
	};
	const open = (): void => {
		const opened = h("div", {
			class: "menu",
			popover: "auto",
			role: "dialog",
			"aria-label": label,
		});
		opened.append(...fill(close));
		opened.addEventListener("toggle", (event) => {
			if (event.newState === "closed") {
				panel = undefined;
				opened.remove();
				button.setAttribute("aria-expanded", "false");
			}
		});
		document.body.append(opened);
		panel = opened;
		opened.showPopover();
		button.setAttribute("aria-expanded", "true");

		const from = button.getBoundingClientRect();
		const { width, height } = opened.getBoundingClientRect();
		const left = Math.max(EDGE, Math.min(from.left, innerWidth - width - EDGE));
		const isBelow = from.bottom + height + EDGE <= innerHeight || from.top < height + EDGE;
		opened.style.left = `${String(left)}px`;
		opened.style.top = `${String(isBelow ? from.bottom + 4 : from.top - height - 4)}px`;
		opened.querySelector<HTMLElement>("input, button, a")?.focus();
	};
	// A click on the button also closes the menu, so remember whether it was open beforehand.
	let wasOpen = false;
	button.addEventListener("pointerdown", () => {
		wasOpen = panel !== undefined;
	});
	button.addEventListener("click", () => {
		if (!wasOpen) {
			open();
		}
		wasOpen = false;
	});
	return button;
}
