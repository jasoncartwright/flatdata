/** Asks for a token, so that private repositories can be opened. */
import type { Access } from "../sources/source.ts";
import { forgetToken, getToken, isToken, saveToken } from "../sources/tokens.ts";
import { h } from "./dom.ts";

export function showAccess({ host, createUrl, advice }: Access, site: string): void {
	const input = h("input", {
		type: "password",
		id: "token",
		autocomplete: "off",
		spellcheck: "false",
		required: true,
		"aria-describedby": "token-error",
	});
	const keep = h("input", { type: "checkbox" });
	const problem = h("p", { id: "token-error", class: "form-error", role: "alert" });
	const cancel = h("button", { type: "button", class: "button" }, "Cancel");
	const remove = h("button", { type: "button", class: "button" }, "Remove token");
	const hasToken = getToken(host) !== undefined;
	remove.hidden = !hasToken;
	const form = h(
		"form",
		{},
		h("h2", { id: "access-title" }, `Open private files from ${site}`),
		h(
			"p",
			{},
			`Flat Data can read your private repositories with an access token from ${site}. `,
			h("a", { href: createUrl, target: "_blank", rel: "noopener" }, "Create one"),
			`, then paste it here. ${advice}`,
		),
		h("label", { for: "token" }, hasToken ? "New token" : "Access token"),
		input,
		problem,
		h("label", { class: "check" }, keep, "Remember it after I close this tab"),
		h(
			"p",
			{ class: "small" },
			`The token stays in this browser and is only sent to ${site}. Files come straight from ${site} to you. While a token is saved, Flat Data doesn't count your visits.`,
		),
		h(
			"div",
			{ class: "actions" },
			h("button", { type: "submit", class: "button is-primary" }, "Save token"),
			cancel,
			remove,
		),
	);
	const dialog = h("dialog", { class: "access-dialog", "aria-labelledby": "access-title" }, form);
	cancel.addEventListener("click", () => {
		dialog.close();
	});
	remove.addEventListener("click", () => {
		forgetToken(host);
		location.reload();
	});
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const token = input.value.trim();
		if (!isToken(token)) {
			problem.textContent = "That doesn't look like a token. Paste the whole of it.";
			input.focus();
		} else if (saveToken(host, token, keep.checked)) {
			// Starting afresh also leaves the visitor counter out of the page.
			location.reload();
		} else {
			problem.textContent = "Your browser didn't let Flat Data save it.";
		}
	});
	dialog.addEventListener("close", () => {
		dialog.remove();
	});
	document.body.append(dialog);
	dialog.showModal();
	input.focus();
}

export function accessButton(access: Access, site: string): HTMLButtonElement {
	const button = h("button", { type: "button", class: "button" }, "Use an access token");
	button.addEventListener("click", () => {
		showAccess(access, site);
	});
	return button;
}
