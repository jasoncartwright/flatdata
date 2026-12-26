/** The page for a person, organisation or group: their repositories. */
import type { Owner, Repository } from "../sources/source.ts";
import { FLAT_TOPIC } from "../sources/source.ts";
import { accessButton } from "./access.ts";
import { ownerBar } from "./bar.ts";
import { h } from "./dom.ts";
import { listMessage, messagePanel, retryButton } from "./messages.ts";
import type { Screen } from "./navigation.ts";

function section(heading: string, repositories: Array<Repository>): Array<Node> {
	if (repositories.length === 0) {
		return [];
	}
	const items = repositories.map(({ name, about, address }) =>
		h("li", {}, h("a", { href: address }, name), h("span", {}, about)),
	);
	return [h("h2", {}, heading), h("ul", { class: "files" }, ...items)];
}

export function renderOwner(owner: Owner): Screen {
	const { site, title, webUrl, access, listRepositories, things = "repositories" } = owner;
	const content = h(
		"main",
		{ class: "content" },
		h("p", { class: "loading", role: "status" }, `Loading ${things}…`),
	);
	const element = h("div", { class: "page" }, ownerBar(owner), content);
	const visit = h("a", { class: "button", href: webUrl }, `View on ${site}`);
	const more = h("button", { type: "button", class: "button" }, "Load more");
	const note = h("p", { role: "status" });
	let found: Array<Repository> = [];
	let nextPage = 1;

	const show = async (): Promise<void> => {
		more.disabled = true;
		const { repositories, hasMore } = await listRepositories(nextPage);
		nextPage += 1;
		found = [...found, ...repositories];
		more.disabled = false;
		more.hidden = !hasMore;
		if (found.length === 0 && !hasMore) {
			const text = `${title} has no public ${things}.`;
			content.replaceChildren(messagePanel({ title: `No ${things}`, text }, visit));
			return;
		}
		const tagged = found.filter(({ isTagged }) => isTagged);
		const others = found.filter(({ isTagged }) => !isTagged);
		content.replaceChildren(
			h("h1", {}, title),
			...section(`Tagged ${FLAT_TOPIC}`, tagged),
			...section(
				tagged.length > 0 ? `Other ${things}` : things.charAt(0).toUpperCase() + things.slice(1),
				others,
			),
			more,
			note,
		);
	};
	more.addEventListener("click", () => {
		show().catch((error: unknown) => {
			more.disabled = false;
			note.textContent = listMessage(error, site).text;
		});
	});
	show().catch((error: unknown) => {
		const message = listMessage(error, site, "owner");
		const token = access ? [accessButton(access, site)] : [];
		content.replaceChildren(messagePanel(message, visit, ...token, retryButton()));
	});
	return { element, close: () => undefined };
}
