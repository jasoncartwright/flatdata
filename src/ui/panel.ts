/** The panel at the side of the page, used for a whole row or a summary of a column. */
import { h } from "./dom.ts";
import { stopPictures } from "./pictures.ts";

let dialog: HTMLDialogElement | undefined;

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

export function showPanel(
	title: string,
	actions: Array<HTMLButtonElement>,
	...content: Array<Node>
): void {
	const panel = getDialog();
	const close = h("button", { type: "button", class: "button" }, "Close");
	close.addEventListener("click", closePanel);

	// Buttons are made again each time, so give the focus back to the one that had it.
	const focused =
		document.activeElement instanceof HTMLElement ? document.activeElement.textContent : undefined;
	stopPictures(panel);
	panel.replaceChildren(
		h("header", {}, h("h2", { id: "details-title" }, title), ...actions, close),
		...content,
	);
	if (!panel.open) {
		panel.showModal();
	}
	(actions.find((button) => button.textContent === focused && !button.disabled) ?? close).focus();
}
