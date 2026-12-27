/** The panel at the side of the page, used for a whole row or a summary of a column. */
import { h } from "./dom.ts";
import { stopPictures } from "./pictures.ts";

let dialog: HTMLDialogElement | undefined;

/** Presses the button in the panel that a key stands for. */
function pressKey(event: KeyboardEvent): void {
	if (!dialog?.open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
		return;
	}
	const button = [...dialog.querySelectorAll("button")].find(
		(one) => one.getAttribute("aria-keyshortcuts") === event.key,
	);
	if (button) {
		event.preventDefault();
		button.click();
	}
}

function getDialog(): HTMLDialogElement {
	if (!dialog?.isConnected) {
		const created = h("dialog", { class: "details", "aria-labelledby": "details-title" });
		created.addEventListener("click", (event) => {
			// Only a click on the backdrop lands on the dialog itself.
			if (event.target === created) {
				created.close();
			}
		});
		created.addEventListener("close", () => {
			stopPictures(created);
		});
		// A click in the panel leaves the focus on the page, so keys are listened for there. Adding the
		// same listener again does nothing.
		document.addEventListener("keydown", pressKey);
		document.body.append(created);
		dialog = created;
	}
	return dialog;
}

export function closePanel(): void {
	dialog?.close();
}

/** Whether something is in the panel, and the panel is open. */
export function isShowing(element: Element): boolean {
	return dialog?.open === true && dialog.contains(element);
}

/** A button that is only an icon, named by its label. A key can press it while the panel is open. */
export function iconButton(icon: string, label: string, key?: string): HTMLButtonElement {
	return h("button", {
		type: "button",
		class: `icon-button is-${icon}`,
		title: label,
		"aria-label": label,
		"aria-keyshortcuts": key,
	});
}

const nameOf = (element: Element): string | null =>
	element.getAttribute("aria-label") ?? element.textContent;

export function showPanel(
	title: string,
	actions: Array<HTMLButtonElement>,
	...content: Array<Node>
): void {
	const panel = getDialog();
	const close = iconButton("cross", "Close");
	close.addEventListener("click", closePanel);

	// Buttons are made again each time, so give the focus back to the one that had it.
	const focused = document.activeElement ? nameOf(document.activeElement) : undefined;
	stopPictures(panel);
	panel.replaceChildren(
		h("header", {}, h("h2", { id: "details-title" }, title), ...actions, close),
		...content,
	);
	if (!panel.open) {
		panel.showModal();
	}
	(actions.find((button) => nameOf(button) === focused && !button.disabled) ?? close).focus();
}
