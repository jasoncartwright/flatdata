/** What an embed shows: a file's rows with a search box, and a link to open them on this site. */
import { openData } from "../data/client.ts";
import { FORMAT_NAMES, formatOf } from "../data/format.ts";
import type { LoadErrorCode, Reply } from "../data/protocol.ts";
import type { Embed } from "../embed.ts";
import { findPlace } from "../sources/index.ts";
import type { Place } from "../sources/source.ts";
import { parseRowLink, parseView, readingFor, rowHash, viewAddress } from "../view.ts";
import { formatCount, formatNumber, h } from "./dom.ts";
import { createLoading } from "./loading.ts";
import { loadMessage, messagePanel, retryButton } from "./messages.ts";
import { createTable } from "./table.ts";
import type { TableHandle } from "./table.ts";

const NEW_TAB = { target: "_blank", rel: "noopener" };

function openLink(address: string): HTMLAnchorElement {
	return h("a", { href: address, ...NEW_TAB }, "Open in Flat Data");
}

function frame(content: HTMLElement, name: string, link: HTMLElement): HTMLElement {
	return h(
		"div",
		{ class: "page" },
		content,
		h("footer", { class: "embed-foot" }, h("span", {}, name), link),
	);
}

function lastPart(path: string): string {
	return path.split("/").at(-1) ?? path;
}

function renderFile(embed: Embed, place: Place, path: string): HTMLElement {
	const { site, address, blockedHelp, readNames } = place;
	const start = parseView(embed.search, embed.pathname);
	const view = {
		...start,
		map: embed.isMapOnly ? (start.map ?? "") : start.map,
		compare: undefined,
		only: undefined,
	};
	const reading = readingFor(place.format ?? formatOf(path), view);
	const row = parseRowLink(location.hash);
	const link = openLink(viewAddress(address, view) + rowHash(row?.line, row?.isOpen));
	const content = h("main", { class: "content is-table" });
	let name = lastPart(path);
	const source = h("span", {}, `${name} from ${place.title}`);
	const element = frame(content, "", link);
	element.querySelector(".embed-foot span")?.replaceWith(source);
	document.title = `${name} - Flat Data`;

	const visit = h(
		"a",
		{ class: "button", href: place.webUrl?.(view.version), ...NEW_TAB },
		`View on ${site}`,
	);
	if (!reading.format && place.listFiles) {
		const text = `Flat Data opens ${FORMAT_NAMES} files.`;
		content.append(messagePanel({ title: "This file can't be shown", text }, visit));
		return element;
	}
	readNames?.()
		.then(({ title, path: better }) => {
			if (better !== undefined) {
				source.textContent = `${better} from ${title}`;
				document.title = `${better} - Flat Data`;
			}
		})
		.catch(() => {
			// The file still opens, under a plainer name.
		});

	const loading = createLoading();
	content.append(loading.element);
	let table: TableHandle | undefined;

	const fail = (code: LoadErrorCode, detail?: string): void => {
		const { title, text } = loadMessage(code, site);
		const reason = code === "blocked" && blockedHelp !== undefined ? blockedHelp : text;
		const whole = detail ? `${reason} The error was: ${detail}` : reason;
		content.replaceChildren(messagePanel({ title, text: whole }, visit, retryButton()));
	};

	const receive = (reply: Reply): void => {
		if (reply.type === "progress") {
			loading.update(reply.bytes, reply.total);
		} else if (reply.type === "failed") {
			fail(reply.code, reply.detail);
		} else if (reply.type === "choose") {
			const { title } = loadMessage("several_files", site);
			const text = "Choose one in Flat Data, then embed that.";
			content.replaceChildren(messagePanel({ title, text }));
		} else if (reply.type === "loaded") {
			if (reply.zip?.name !== undefined) {
				name = lastPart(reply.zip.name);
				source.textContent = `${name} from ${place.title}`;
				document.title = `${name} - Flat Data`;
			}
			const named = reply.tabs.findIndex((tab) => tab.name !== undefined && tab.name === view.tab);
			const tab = Math.max(0, named);
			const info = reply.tabs[tab];
			if (info) {
				table = createTable({
					tab,
					info,
					view,
					// Opening it would cover the embed and take the focus from the page around it.
					row: row && { ...row, isOpen: false },
					embed,
					getFileName: () => name,
					send: client.send,
					onChange: (next, nextLine) => {
						link.href = viewAddress(address, next) + rowHash(nextLine);
					},
				});
				content.replaceChildren(table.element);
				if (info.totalRows !== undefined) {
					const all = formatCount(info.totalRows, "row");
					const part = `First ${formatNumber(info.rowCount)} of ${all}`;
					link.before(h("span", { class: "embed-part" }, part));
				}
			}
		} else {
			table?.receive(reply);
		}
	};
	const client = openData(place.fileRequests(view.version), reading, receive);
	return element;
}

export function renderEmbed(embed: Embed): HTMLElement {
	const place = findPlace(embed.pathname, embed.search);
	if (typeof place === "object" && "fileRequests" in place && place.path !== undefined) {
		return renderFile(embed, place, place.path);
	}
	const text = "An embed needs the address of a data file. This one leads somewhere else.";
	const message = messagePanel({ title: "Nothing to show here", text });
	return frame(h("main", { class: "content" }, message), "", openLink("/"));
}
