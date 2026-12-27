/** The window that sets up an embed or a badge, shows how it will look and gives its code. */
import { badgeHtml, badgeMarkdown } from "../badge.ts";
import type { Column } from "../data/columns.ts";
import { embedAddress, embedHtml } from "../embed.ts";
import { viewAddress } from "../view.ts";
import type { View } from "../view.ts";
import { formatNumber, h } from "./dom.ts";

export type Kind = "table" | "map" | "both" | "badge";

const LABELS: Record<Kind, string> = { table: "Table", map: "Map", both: "Both", badge: "Badge" };
const DEFAULT_HEIGHT = 420;
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 2000;

export interface EmbedSettings {
	address: string;
	view: View;
	name: string;
	columns: Array<Column>;
	hasPlaces: boolean;
	/** Whether the file was opened with an access token, which embeds don't use. */
	hasToken: boolean;
}

/** Some code to copy, with its button. */
function codeBlock(label: string, code: string, button: string): HTMLElement {
	const text = h("textarea", { readonly: true, rows: 5, spellcheck: "false", "aria-label": label });
	text.value = code;
	const copy = h("button", { type: "button", class: "button is-primary" }, button);
	const status = h("span", { class: "small", role: "status" }, label);
	copy.addEventListener("click", () => {
		navigator.clipboard
			.writeText(code)
			.then(() => {
				status.textContent = "Copied";
			})
			.catch(() => {
				text.select();
				status.textContent = "Press Ctrl+C or ⌘C to copy it";
			});
	});
	return h("div", { class: "embed-code" }, text, h("div", {}, copy, status));
}

/** A list of columns to tick, folded away until someone wants it. */
function columnChoice(
	columns: Array<Column>,
	ticked: Array<string> | undefined,
	onChange: () => void,
): { element: HTMLElement; read: () => Array<string> | undefined } {
	const summary = h("summary", {});
	// Names that this file doesn't have are ignored, as they are in the table.
	const known = ticked?.filter((wanted) => columns.some(({ name }) => name === wanted)) ?? [];
	const boxes = columns.map(({ name }) =>
		h("input", { type: "checkbox", checked: known.length === 0 || known.includes(name) }),
	);
	const read = (): Array<string> | undefined => {
		const names = columns.flatMap(({ name }, index) => (boxes[index]?.checked ? [name] : []));
		// An embed with no columns would be no use, so that means all of them too.
		return names.length === 0 || names.length === columns.length ? undefined : names;
	};
	const refresh = (): void => {
		const total = formatNumber(columns.length);
		const chosen = read();
		summary.textContent = chosen ? `${formatNumber(chosen.length)} of ${total}` : `All ${total}`;
	};
	const setAll = (label: string, isChecked: boolean): HTMLElement => {
		const button = h("button", { type: "button", class: "link-button" }, label);
		button.addEventListener("click", () => {
			for (const box of boxes) {
				box.checked = isChecked;
			}
			refresh();
			onChange();
		});
		return button;
	};
	const list = h(
		"div",
		{ class: "embed-columns" },
		h("p", {}, setAll("Tick all", true), setAll("Untick all", false)),
		...columns.map(({ name }, index) => h("label", {}, boxes[index] ?? "", name)),
	);
	list.addEventListener("change", () => {
		refresh();
		onChange();
	});
	refresh();
	return { element: h("details", {}, summary, list), read };
}

export function showEmbed(settings: EmbedSettings, start?: Kind): void {
	const { address, view, name, columns, hasPlaces, hasToken } = settings;
	const canMap = hasPlaces || Boolean(view.map);
	const kinds: Array<Kind> = canMap ? ["table", "map", "both", "badge"] : ["table", "badge"];
	let kind: Kind = start ?? (canMap && view.map !== undefined ? "map" : "table");
	let height = DEFAULT_HEIGHT;
	let previewed = "";
	let frame: HTMLIFrameElement | undefined;

	const preview = h("div", { class: "embed-preview" });
	const codes = h("div", {});
	const choice = columnChoice(columns, view.columns, () => {
		refresh();
	});
	const heightInput = h("input", {
		type: "number",
		value: height,
		min: MIN_HEIGHT,
		max: MAX_HEIGHT,
		step: 10,
	});
	const sizes = h(
		"div",
		{},
		h("div", { class: "embed-field" }, h("span", {}, "Columns"), choice.element),
		h("label", { class: "embed-field" }, h("span", {}, "Height, in pixels"), heightInput),
	);

	const showFrame = (src: string): void => {
		if (previewed !== src) {
			previewed = src;
			// A new frame each time, as changing its address would add to the Back button's list.
			frame = h("iframe", { src, title: "Preview" });
			preview.replaceChildren(frame);
		}
		if (frame) {
			frame.style.height = `${String(height)}px`;
		}
	};

	function refresh(): void {
		sizes.hidden = kind === "badge";
		preview.classList.toggle("is-badge", kind === "badge");
		if (kind === "badge") {
			const target = viewAddress(address, view);
			previewed = "";
			preview.replaceChildren(
				h(
					"a",
					{ href: target, target: "_blank", rel: "noopener" },
					h("img", { src: "/badge.svg", alt: "Open in Flat Data" }),
				),
			);
			codes.replaceChildren(
				codeBlock("For a README", badgeMarkdown(target), "Copy Markdown"),
				codeBlock("For a web page", badgeHtml(target), "Copy HTML"),
			);
			return;
		}
		const map = kind === "table" ? undefined : (view.map ?? "");
		const embed = embedAddress(
			address,
			{ ...view, map },
			{ columns: choice.read(), isMapOnly: kind === "map" },
		);
		showFrame(embed);
		codes.replaceChildren(
			codeBlock("Paste it into your page's HTML", embedHtml(embed, name, height), "Copy code"),
		);
	}

	heightInput.addEventListener("input", () => {
		const wanted = Math.round(heightInput.valueAsNumber);
		if (wanted >= MIN_HEIGHT && wanted <= MAX_HEIGHT) {
			height = wanted;
			refresh();
		}
	});
	heightInput.addEventListener("change", () => {
		heightInput.value = String(height);
	});
	const options = kinds.map((option) => {
		const input = h("input", {
			type: "radio",
			name: "embed-kind",
			value: option,
			checked: option === kind,
		});
		input.addEventListener("change", () => {
			kind = option;
			refresh();
		});
		return h("label", {}, input, h("span", {}, LABELS[option]));
	});

	// Without this the preview would take the focus, and keep the Escape key from the window.
	const close = h("button", { type: "button", class: "button", autofocus: true }, "Close");
	const dialog = h(
		"dialog",
		{ class: "embed-dialog", "aria-labelledby": "embed-title" },
		h("section", { class: "embed-look", "aria-label": "Preview" }, h("p", {}, "Preview"), preview),
		h(
			"div",
			{ class: "embed-form" },
			h("div", { class: "embed-head" }, h("h2", { id: "embed-title" }, "Embed"), close),
			h(
				"fieldset",
				{ class: "segments" },
				h("legend", { class: "unseen" }, "What to show"),
				...options,
			),
			...(hasToken
				? [h("p", { class: "small" }, "Embeds only open public files. They don't use your token.")]
				: []),
			sizes,
			codes,
		),
	);
	close.addEventListener("click", () => {
		dialog.close();
	});
	dialog.addEventListener("click", (event) => {
		// Only the backdrop around the window counts as the dialog itself.
		if (event.target === dialog) {
			dialog.close();
		}
	});
	dialog.addEventListener("close", () => {
		dialog.remove();
	});
	refresh();
	document.body.append(dialog);
	dialog.showModal();
}
