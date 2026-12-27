/** A button that opens a list to choose from, with a second list that can take its place. */
import { h } from "./dom.ts";
import { createList } from "./picker-list.ts";
import type { ListSettings } from "./picker-list.ts";

export interface PickerSettings {
	/** Named in messages when a list can't be loaded. */
	site: string;
	/** Says what the button chooses, to people who can't see where it is. */
	name: string;
	/** What is chosen now, shown on the button. */
	current: Array<Node | string>;
	list: ListSettings;
	/** Reached from a line under the main list, which says what is chosen from it now. */
	second?: { name: string; current: string; backLabel: string; list: ListSettings };
}

export interface Picker {
	element: HTMLElement;
	button: HTMLButtonElement;
	/** What the button says now. */
	getCurrent: () => string;
	setCurrent: (...current: Array<Node | string>) => void;
}

export function createPicker({ site, name, current, list, second }: PickerSettings): Picker {
	const text = h("span", { class: "picker-current" });
	const button = h(
		"button",
		{ type: "button", class: "picker-button", "aria-haspopup": "true", "aria-expanded": "false" },
		text,
	);
	const setCurrent = (...parts: Array<Node | string>): void => {
		text.replaceChildren(...parts);
		button.setAttribute("aria-label", `${name}: ${text.textContent}`);
		button.title = text.textContent;
	};
	setCurrent(...current);

	const panel = h("div", { class: "picker-panel" });
	panel.hidden = true;
	const root = h("div", { class: "picker" }, button, panel);
	const close = (): void => {
		panel.hidden = true;
		button.setAttribute("aria-expanded", "false");
		main.close();
		other?.close();
	};
	const main = createList(list, site, close);
	const other = second && createList(second.list, site, close);
	const swap = h("button", { type: "button", class: "picker-swap" });
	const show = (isOther: boolean): void => {
		swap.classList.toggle("is-back", isOther);
		if (second) {
			swap.replaceChildren(
				...(isOther
					? [second.backLabel]
					: [
							`${second.name} `,
							h("strong", {}, second.current),
							h("span", { class: "picker-change" }, "Change"),
						]),
			);
		}
		(isOther ? main : other)?.close();
		(isOther ? other : main)?.open();
	};
	swap.addEventListener("click", () => {
		show(!swap.classList.contains("is-back"));
	});
	panel.append(main.element, ...(other ? [other.element, swap] : []));

	button.addEventListener("click", () => {
		if (panel.hidden) {
			panel.hidden = false;
			button.setAttribute("aria-expanded", "true");
			show(false);
		} else {
			close();
		}
	});
	root.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && !panel.hidden) {
			close();
			button.focus();
		}
	});
	root.addEventListener("focusout", (event) => {
		const isLeaving = event.relatedTarget instanceof Node && !root.contains(event.relatedTarget);
		if (isLeaving) {
			close();
		}
	});
	// Clicking somewhere that can't take focus gives no focusout target to check.
	const onPointer = (event: PointerEvent): void => {
		if (!root.isConnected) {
			document.removeEventListener("pointerdown", onPointer);
		} else if (event.target instanceof Node && !root.contains(event.target)) {
			close();
		}
	};
	document.addEventListener("pointerdown", onPointer);
	return { element: root, button, getCurrent: () => text.textContent, setCurrent };
}
