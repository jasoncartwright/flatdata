/** On a phone, one button that holds what there is no room for above the table. */
import { h } from "./dom.ts";
import { menuButton, setStandIn } from "./menu.ts";

export interface MoreAction {
	label: string;
	/** What is chosen now. */
	detail?: string;
	/** The button that does it where there is room for it. */
	button: HTMLButtonElement;
}

/** Each group has a line between it and the next. */
export function moreButton(
	getGroups: () => Array<Array<MoreAction>>,
	link?: { href: string; label: string },
): HTMLButtonElement {
	const more = h("button", { type: "button", class: "more-button" }, "More");
	return menuButton(more, "More", (close) => {
		const groups: Array<Array<HTMLElement>> = getGroups().map((actions) =>
			actions.map(({ label, detail, button }) => {
				const item = h(
					"button",
					{ type: "button", class: "menu-item" },
					h("span", {}, label),
					...(detail === undefined ? [] : [h("span", { class: "menu-count" }, detail)]),
				);
				item.addEventListener("click", () => {
					close();
					setStandIn(button, more);
					button.click();
				});
				return item;
			}),
		);
		if (link) {
			groups.push([h("a", { class: "menu-item", href: link.href }, link.label)]);
		}
		return groups
			.filter((items) => items.length > 0)
			.flatMap((items, index) => (index === 0 ? items : [h("hr"), ...items]));
	});
}
