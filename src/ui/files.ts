/** The page for a whole repository, or a folder in one: its data files. */
import type { Place } from "../sources/source.ts";
import { viewQuery } from "../view.ts";
import type { View } from "../view.ts";
import { FORMAT_NAMES } from "../data/format.ts";
import { accessButton } from "./access.ts";
import { PARTIAL_LIST, sortFiles, topBar } from "./bar.ts";
import { formatBytes, formatCount, h } from "./dom.ts";
import { listMessage, messagePanel, retryButton } from "./messages.ts";
import type { Navigation, Screen } from "./navigation.ts";

export function renderFiles(place: Place, view: View, { go, replace }: Navigation): Screen {
	const { site, folder, access, listFiles, thing = "repository" } = place;
	const content = h(
		"main",
		{ class: "content" },
		h("p", { class: "loading", role: "status" }, "Loading files…"),
	);
	const element = h(
		"div",
		{ class: "page" },
		topBar(place, { getView: () => view, go }).element,
		content,
	);
	const visit = h("a", { class: "button", href: place.webUrl() }, `View on ${site}`);
	let isOpen = true;

	const show = async (): Promise<void> => {
		const list = await listFiles?.();
		if (!isOpen || !list) {
			return;
		}
		const files = sortFiles(list.files).filter(
			({ path }) => folder === undefined || path.startsWith(`${folder}/`),
		);
		const [only] = files;
		if (files.length === 1 && only) {
			replace(only.address + viewQuery(view));
			return;
		}
		if (files.length === 0) {
			const where = folder === undefined ? `This ${thing}` : `The folder ${folder}`;
			const other = list.parquetCount
				? " Its data is in Parquet files, which Flat Data can't open yet."
				: "";
			const text = `${where} has no ${FORMAT_NAMES} files.${other}`;
			content.replaceChildren(messagePanel({ title: "No data files", text }, visit));
			return;
		}
		content.replaceChildren(
			h("h1", {}, formatCount(files.length, "data file")),
			...(folder === undefined ? [] : [h("p", {}, `In ${folder}`)]),
			...(list.isPartial ? [h("p", {}, PARTIAL_LIST)] : []),
			h(
				"ul",
				{ class: "files" },
				...files.map(({ path, size, address }) =>
					h(
						"li",
						{},
						h("a", { href: address }, path),
						...(size === undefined ? [] : [h("span", {}, formatBytes(size))]),
					),
				),
			),
		);
	};
	show().catch((error: unknown) => {
		const token = access ? [accessButton(access, site)] : [];
		content.replaceChildren(messagePanel(listMessage(error, site), visit, ...token, retryButton()));
	});
	return {
		element,
		close: () => {
			isOpen = false;
		},
	};
}
