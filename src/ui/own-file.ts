/** Ways to open a file from the visitor's own computer: choosing one, or dropping it on the page. */
import { h } from "./dom.ts";
import { messagePanel } from "./messages.ts";

type Open = (file: File) => void;

/** Browsers say that a file is still over the page a few times a second. */
const STILL_HERE_MS = 500;
/** Windows that a file opening behind them would be confusing. An open row closes by itself. */
const BUSY = "dialog:modal:not(.details)";

/** Kept so that the browser doesn't tidy it away while its window is open. */
let picker: HTMLInputElement | undefined;

export function chooseFile(open: Open): void {
	const input = h("input", { type: "file" });
	picker = input;
	input.addEventListener("change", () => {
		const file = input.files?.[0];
		picker = undefined;
		if (file) {
			open(file);
		}
	});
	picker.click();
}

export function chooseButton(open: Open): HTMLButtonElement {
	const button = h("button", { type: "button", class: "button is-primary" }, "Choose a file");
	button.addEventListener("click", () => {
		chooseFile(open);
	});
	return button;
}

/** For a file that was open before the page was reloaded. */
export function forgottenMessage(open: Open): HTMLElement {
	return messagePanel(
		{
			title: "Choose the file again",
			text: "This page showed a file from someone's own device. It was never uploaded, so it has to be chosen again each time the page is loaded.",
		},
		chooseButton(open),
		h("a", { class: "button", href: "/" }, "Open something else"),
	);
}

/** Opens files that are dropped anywhere on the page. */
export function acceptDrops(open: Open): void {
	const { classList } = document.documentElement;
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** Pictures dragged from the page itself look like files too. */
	let isFromPage = false;
	const hide = (): void => {
		clearTimeout(timer);
		classList.remove("is-dropping");
	};
	const holdsFile = ({ dataTransfer }: DragEvent): boolean =>
		!isFromPage && dataTransfer?.types.includes("Files") === true;

	document.addEventListener("dragstart", () => {
		isFromPage = true;
	});
	document.addEventListener("dragend", () => {
		isFromPage = false;
	});
	document.addEventListener("dragover", (event) => {
		if (!holdsFile(event)) {
			return;
		}
		// Otherwise the browser leaves the page to open the file itself.
		event.preventDefault();
		hide();
		if (!document.querySelector(BUSY)) {
			classList.add("is-dropping");
			timer = setTimeout(hide, STILL_HERE_MS);
		}
	});
	document.addEventListener("drop", (event) => {
		if (!holdsFile(event)) {
			return;
		}
		event.preventDefault();
		hide();
		const file = event.dataTransfer?.files[0];
		if (file && !document.querySelector(BUSY)) {
			open(file);
		}
	});
}
