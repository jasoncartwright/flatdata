/** The page for one file, open as a table. */
import { openData } from "../data/client.ts";
import { formatOf } from "../data/format.ts";
import type { LoadErrorCode, TabInfo } from "../data/protocol.ts";
import type { Place } from "../sources/source.ts";
import { viewQuery } from "../view.ts";
import type { View } from "../view.ts";
import { topBar } from "./bar.ts";
import { formatBytes, h } from "./dom.ts";
import { listMessage, loadMessage, messagePanel, retryButton } from "./messages.ts";
import type { Navigation, Screen } from "./navigation.ts";
import { closeRow } from "./row-details.ts";
import { createTable } from "./table.ts";
import type { TableHandle } from "./table.ts";

export function renderFile(
	place: Place,
	path: string,
	start: View,
	navigation: Navigation,
): Screen {
	const { site, address, listFiles } = place;
	let view = start;
	let table: TableHandle | undefined;
	const content = h("main", { class: "content is-table" });
	const element = h(
		"div",
		{ class: "page" },
		topBar(place, () => view, navigation.go),
		content,
	);
	const visit = h("a", { class: "button", href: place.webUrl(view.version) }, `View on ${site}`);

	const format = formatOf(path);
	if (!format && listFiles) {
		const text = "Flat Data opens CSV, TSV, JSON and GeoJSON files. Choose another file above.";
		content.append(messagePanel({ title: "Not a data file", text }, visit));
		return { element, close: () => undefined };
	}

	const loading = h("p", { class: "loading", role: "status" }, "Loading…");
	content.append(loading);

	const saveView = (next: View): void => {
		view = next;
		navigation.replace(address + viewQuery(view));
	};

	const showTab = (tabs: Array<TabInfo>, index: number): void => {
		const info = tabs[index];
		if (!info) {
			return;
		}
		const { send } = client;
		table?.close();
		table = createTable({ tab: index, info, view, send, onChange: saveView });
		const buttons = tabs.map(({ name = "", rowCount }, position) => {
			const button = h(
				"button",
				{ type: "button", "aria-pressed": position === index ? "true" : "false" },
				name,
				h("span", {}, new Intl.NumberFormat().format(rowCount)),
			);
			button.addEventListener("click", () => {
				saveView({ version: view.version, tab: name, filters: {} });
				showTab(tabs, position);
				content.querySelector<HTMLElement>('.tabs [aria-pressed="true"]')?.focus();
			});
			return button;
		});
		const nav = h("nav", { class: "tabs", "aria-label": "Lists in this file" }, ...buttons);
		content.replaceChildren(...(tabs.length > 1 ? [nav] : []), table.element);
	};

	const fail = async (code: LoadErrorCode, detail?: string): Promise<void> => {
		let message = loadMessage(code, site);
		if (code === "not_found") {
			// A missing file and a private repository look the same until the site is asked.
			try {
				await listFiles?.();
			} catch (error) {
				message = listMessage(error, site);
			}
		}
		const text = detail ? `${message.text} The error was: ${detail}` : message.text;
		content.replaceChildren(messagePanel({ title: message.title, text }, visit, retryButton()));
	};

	const client = openData(place.fileUrl(view.version), format, (reply) => {
		if (reply.type === "progress") {
			loading.textContent = `Loading… ${formatBytes(reply.bytes)}`;
		} else if (reply.type === "loaded") {
			const named = reply.tabs.findIndex(({ name }) => name !== undefined && name === view.tab);
			showTab(reply.tabs, Math.max(0, named));
		} else if (reply.type === "failed") {
			void fail(reply.code, reply.detail);
		} else {
			table?.receive(reply);
		}
	});

	return {
		element,
		close: () => {
			table?.close();
			client.close();
			closeRow();
		},
	};
}
