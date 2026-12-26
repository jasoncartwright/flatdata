/** The bar across the top of every page but the home page, with its file and version pickers. */
import type { DataFile, Place } from "../sources/source.ts";
import { viewQuery } from "../view.ts";
import type { View } from "../view.ts";
import { formatBytes, formatDate, h } from "./dom.ts";
import { createPicker } from "./picker.ts";
import type { Page } from "./picker.ts";

const SHORT_ID = 7;
export const PARTIAL_LIST =
	"This repository is very large, so some files are missing from this list.";

const collator = new Intl.Collator(undefined, { numeric: true });

/** Files nearest the top of the repository come first. */
export function sortFiles(files: Array<DataFile>): Array<DataFile> {
	return files.toSorted((a, b) => {
		const depth = a.path.split("/").length - b.path.split("/").length;
		return depth || collator.compare(a.path, b.path);
	});
}

function filePicker(
	{ site, path, address, listFiles }: Place,
	go: (to: string) => void,
): Array<HTMLElement> {
	if (!listFiles) {
		return path === undefined ? [] : [h("span", { class: "file-name" }, path)];
	}
	const load = async (): Promise<Page> => {
		const { files, isPartial } = await listFiles();
		return {
			options: sortFiles(files).map((file) => ({
				id: file.address,
				label: file.path,
				detail: file.size === undefined ? "" : formatBytes(file.size),
			})),
			note: isPartial ? PARTIAL_LIST : "",
		};
	};
	return [
		createPicker({
			site,
			name: "File",
			current: path ?? "Choose a file",
			currentId: address,
			searchLabel: "Find a file",
			load,
			choose: go,
		}),
	];
}

function versionPicker(
	place: Place,
	getView: () => View,
	go: (to: string) => void,
): Array<HTMLElement> {
	const { site, address, listVersions } = place;
	if (!listVersions) {
		return [];
	}
	const { version } = getView();
	const load = async (page: number): Promise<Page> => {
		const { versions, hasMore } = await listVersions(page);
		const latest = { id: "", label: "Latest", detail: "Always the newest version" };
		return {
			options: [
				...(page === 1 ? [latest] : []),
				...versions.map(({ id, date, message }) => ({
					id,
					label: formatDate(date),
					detail: message,
				})),
			],
			more: hasMore ? async () => await load(page + 1) : undefined,
		};
	};
	return [
		createPicker({
			site,
			name: "Version",
			current: version === undefined ? "Latest" : version.slice(0, SHORT_ID),
			currentId: version ?? "",
			searchLabel: "Find a version",
			moreLabel: "Load older versions",
			load: async () => await load(1),
			choose: (id) => {
				go(address + viewQuery({ ...getView(), version: id === "" ? undefined : id }));
			},
		}),
	];
}

export function topBar(
	place?: Place,
	getView?: () => View,
	go?: (to: string) => void,
): HTMLElement {
	const brand = h("a", { class: "brand", href: "/" }, "Flat Data");
	if (!place) {
		return h("header", { class: "bar" }, brand);
	}
	const version = getView?.().version;
	return h(
		"header",
		{ class: "bar" },
		brand,
		h("a", { class: "repo", href: place.homeAddress }, place.title),
		...(go && place.path !== undefined ? filePicker(place, go) : []),
		...(go && getView ? versionPicker(place, getView, go) : []),
		h("a", { class: "source", href: place.webUrl(version) }, `View on ${place.site}`),
	);
}
