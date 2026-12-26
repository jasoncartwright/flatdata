/** The bar across the top of every page but the home page, with its file and version pickers. */
import type { DataFile, Owner, Place } from "../sources/source.ts";
import { PREVIOUS, viewQuery } from "../view.ts";
import type { View } from "../view.ts";
import { getToken } from "../sources/tokens.ts";
import { showAccess } from "./access.ts";
import { formatBytes, formatDate, formatSizeChange, h } from "./dom.ts";
import { createPicker } from "./picker.ts";
import type { Notes, Page } from "./picker.ts";
import { versionListsOf } from "./version-lists.ts";

export const SHORT_ID = 7;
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

function refPicker(
	{ site, ref, address, listRefs }: Place,
	getView: () => View,
	go: (to: string) => void,
): Array<HTMLElement> {
	if (!listRefs) {
		return [];
	}
	const load = async (page: number): Promise<Page> => {
		const { refs, hasMore } = await listRefs(page);
		return {
			options: refs.map(({ name, kind, address: id }) => ({ id, label: name, detail: kind })),
			more: hasMore ? async () => await load(page + 1) : undefined,
		};
	};
	return [
		createPicker({
			site,
			name: "Branch",
			current: ref ?? "Default",
			currentId: address,
			searchLabel: "Find a branch or tag",
			load: async () => await load(1),
			choose: (to) => {
				// Versions belong to the branch they were chosen on.
				go(to + viewQuery({ ...getView(), version: undefined, compare: undefined }));
			},
		}),
	];
}

function versionPicker(
	place: Place,
	getView: () => View,
	go: (to: string) => void,
	isComparing: boolean,
	notes?: Notes,
): Array<HTMLElement> {
	const { site, address } = place;
	const lists = versionListsOf(place);
	if (!lists) {
		return [];
	}
	const { version, compare } = getView();
	const first = isComparing
		? [
				{ id: "", label: "Nothing", detail: "Just show this version" },
				{ id: PREVIOUS, label: "Previous version", detail: "See what the last update changed" },
			]
		: [{ id: "", label: "Latest", detail: "Always the newest version" }];
	const load = async (page: number): Promise<Page> => {
		const { versions, hasMore } = await lists.read(page);
		return {
			options: [
				...(page === 1 ? first : []),
				...versions.map(({ id, date, message, sizeChange }, index) => ({
					id,
					previous: versions[index + 1]?.id,
					label: formatDate(date),
					detail:
						sizeChange === undefined ? message : `${formatSizeChange(sizeChange)}, ${message}`,
				})),
			],
			more: hasMore ? async () => await load(page + 1) : undefined,
		};
	};
	const shared = { site, notes, moreLabel: "Load older versions", load: async () => await load(1) };
	if (isComparing) {
		const others: Record<string, string> = { "": "Nothing", [PREVIOUS]: "Previous version" };
		return [
			createPicker({
				...shared,
				name: "Compare",
				current: others[compare ?? ""] ?? compare?.slice(0, SHORT_ID) ?? "",
				currentId: compare ?? "",
				searchLabel: "Find a version to compare with",
				choose: (id) => {
					const next = { ...getView(), compare: id === "" ? undefined : id, only: undefined };
					go(address + viewQuery(next));
				},
			}),
		];
	}
	return [
		createPicker({
			...shared,
			name: "Version",
			current: version === undefined ? "Latest" : version.slice(0, SHORT_ID),
			currentId: version ?? "",
			searchLabel: "Find a version",
			choose: (id) => {
				go(address + viewQuery({ ...getView(), version: id === "" ? undefined : id }));
			},
		}),
	];
}

export function ownerBar({ site, title, address, webUrl }: Owner): HTMLElement {
	return h(
		"header",
		{ class: "bar" },
		h("a", { class: "brand", href: "/" }, "Flat Data"),
		h("a", { class: "repo", href: address }, title),
		h("a", { class: "source", href: webUrl }, `View on ${site}`),
	);
}

export function topBar(
	place?: Place,
	getView?: () => View,
	go?: (to: string) => void,
	notes?: Notes,
): HTMLElement {
	const brand = h("a", { class: "brand", href: "/" }, "Flat Data");
	if (!place) {
		return h("header", { class: "bar" }, brand);
	}
	const version = getView?.().version;
	const { access } = place;
	const accessButton = h("button", { type: "button", class: "access" }, "Token in use");
	accessButton.addEventListener("click", () => {
		if (access) {
			showAccess(access, place.site);
		}
	});
	return h(
		"header",
		{ class: "bar" },
		brand,
		h("a", { class: "repo", href: place.homeAddress }, place.title),
		...(go && getView ? refPicker(place, getView, go) : []),
		...(go && place.path !== undefined ? filePicker(place, go) : []),
		...(go && getView ? versionPicker(place, getView, go, false, notes) : []),
		...(go && getView ? versionPicker(place, getView, go, true, notes) : []),
		...(access && getToken(access.host) !== undefined ? [accessButton] : []),
		h("a", { class: "source", href: place.webUrl(version) }, `View on ${place.site}`),
	);
}
