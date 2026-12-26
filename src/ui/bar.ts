/**
 * The bar across the top of every page but the home page. The path on the left chooses the file, and
 * the buttons on the right choose its version and what to compare it with.
 */
import type { DataFile, Owner, Place } from "../sources/source.ts";
import { PREVIOUS, viewAddress } from "../view.ts";
import type { View } from "../view.ts";
import { getToken } from "../sources/tokens.ts";
import { showAccess } from "./access.ts";
import { formatBytes, formatDate, formatShortDate, formatSizeChange, h } from "./dom.ts";
import { createPicker } from "./picker.ts";
import type { ListSettings, Notes, Option, Page, Picker } from "./picker.ts";
import { versionListsOf } from "./version-lists.ts";

export interface BarSettings {
	getView: () => View;
	go: (to: string) => void;
	notes?: Notes;
}

export interface Bar {
	element: HTMLElement;
	/** Shows a version by its date, once that is known, in place of its ID. */
	setVersionDate: (date: string) => void;
	setCompareDate: (date: string) => void;
}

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

/** Words that are left out where there isn't room. */
function wide(text: string): HTMLElement {
	return h("span", { class: "wide" }, text);
}

/** The folders give way first when there isn't room, so the file's own name stays readable. */
function pathParts(path: string): Array<HTMLElement> {
	const at = path.lastIndexOf("/") + 1;
	return [
		...(at === 0 ? [] : [h("span", { class: "path-folder" }, path.slice(0, at))]),
		h("strong", {}, path.slice(at)),
	];
}

function filePart({ site, path, address, listFiles }: Place, go: BarSettings["go"]): HTMLElement {
	if (!listFiles) {
		return h("span", { class: "file-name" }, ...pathParts(path ?? ""));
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
	return createPicker({
		site,
		name: "File",
		current: pathParts(path ?? ""),
		lists: [{ name: "Files", currentId: address, searchLabel: "Find a file", load, choose: go }],
	}).element;
}

function refList({ address, listRefs }: Place, { getView, go }: BarSettings): Array<ListSettings> {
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
		{
			name: "Branches and tags",
			currentId: address,
			searchLabel: "Find a branch or tag",
			load: async () => await load(1),
			choose: (to) => {
				// Versions belong to the branch they were chosen on.
				go(viewAddress(to, { ...getView(), version: undefined, compare: undefined }));
			},
		},
	];
}

/** The versions of a file, after any other choices. */
function versionList(
	place: Place,
	first: Array<Option>,
	settings: Omit<ListSettings, "name" | "load">,
): Array<ListSettings> {
	const lists = versionListsOf(place);
	if (!lists) {
		return [];
	}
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
	return [
		{
			...settings,
			name: "Versions",
			moreLabel: "Load older versions",
			load: async () => await load(1),
		},
	];
}

function versionPicker(place: Place, settings: BarSettings): Picker | undefined {
	const { site, address, ref, path } = place;
	const { getView, go, notes } = settings;
	const { version } = getView();
	const latest = { id: "", label: "Latest", detail: "Always the newest version" };
	const versions = versionList(place, [latest], {
		notes,
		currentId: version ?? "",
		searchLabel: "Find a version",
		choose: (id) => {
			go(viewAddress(address, { ...getView(), version: id === "" ? undefined : id }));
		},
	});
	const lists = [...(path === undefined ? [] : versions), ...refList(place, settings)];
	if (lists.length === 0) {
		return undefined;
	}
	if (path === undefined) {
		return createPicker({ site, name: "Branch", current: [ref ?? "Default branch"], lists });
	}
	const newest = ref === undefined ? ["Latest", wide(" version")] : [`Latest on ${ref}`];
	const current = version === undefined ? newest : [version.slice(0, SHORT_ID)];
	const picker = createPicker({ site, name: "Version", current, lists });
	picker.element.classList.toggle("is-set", version !== undefined);
	return picker;
}

function comparePicker(place: Place, settings: BarSettings): Picker | undefined {
	const { site, address } = place;
	const { getView, go, notes } = settings;
	const { compare } = getView();
	const choose = (id?: string): void => {
		go(viewAddress(address, { ...getView(), compare: id, only: undefined }));
	};
	const lists = versionList(
		place,
		[{ id: PREVIOUS, label: "Previous version", detail: "See what the last update changed" }],
		{ notes, currentId: compare, searchLabel: "Find a version to compare with", choose },
	);
	if (lists.length === 0) {
		return undefined;
	}
	const picker = createPicker({
		site,
		name: "Compare",
		current: compare === undefined ? ["Compare"] : comparedWith(compare),
		lists,
	});
	if (compare !== undefined) {
		const stop = h("button", {
			type: "button",
			class: "picker-clear",
			"aria-label": "Stop comparing",
			title: "Stop comparing",
		});
		stop.addEventListener("click", () => {
			choose();
		});
		picker.element.classList.add("is-set");
		picker.element.append(stop);
	}
	return picker;
}

function comparedWith(compare: string): Array<Node | string> {
	const other = compare === PREVIOUS ? "previous version" : compare.slice(0, SHORT_ID);
	return [`Compared with ${other}`];
}

function brand(): HTMLElement {
	return h("a", { class: "brand", href: "/" }, "Flat Data");
}

function sourceLink(href: string, site: string): HTMLElement {
	return h("a", { class: "source", href }, wide("View on "), site);
}

/** For pages that aren't about a place. */
export function plainBar(): HTMLElement {
	return h("header", { class: "bar" }, brand());
}

export function ownerBar({ site, title, address, webUrl }: Owner): HTMLElement {
	return h(
		"header",
		{ class: "bar" },
		brand(),
		h("a", { class: "repo", href: address }, title),
		sourceLink(webUrl, site),
	);
}

export function topBar(place: Place, settings: BarSettings): Bar {
	const { access, path, title, homeAddress, site } = place;
	const accessButton = h("button", { type: "button", class: "access" }, "Token in use");
	accessButton.addEventListener("click", () => {
		if (access) {
			showAccess(access, site);
		}
	});
	const home = { class: "repo", href: homeAddress, title };
	const crumbs =
		path === undefined
			? [h("a", home, title)]
			: [
					h("a", home, wide(title), h("span", { class: "narrow", "aria-hidden": "true" }, "…")),
					h("span", { class: "slash", "aria-hidden": "true" }, "/"),
					filePart(place, settings.go),
				];
	const version = versionPicker(place, settings);
	const compare = path === undefined ? undefined : comparePicker(place, settings);
	const tools = [version, compare].flatMap((picker) => (picker ? [picker.element] : []));
	const element = h(
		"header",
		{ class: "bar" },
		brand(),
		h("div", { class: "crumbs" }, ...crumbs),
		...(tools.length === 0 ? [] : [h("div", { class: "tools" }, ...tools)]),
		...(access && getToken(access.host) !== undefined ? [accessButton] : []),
		sourceLink(place.webUrl(settings.getView().version), site),
	);
	return {
		element,
		setVersionDate: (date) => {
			version?.setCurrent(formatShortDate(date));
		},
		setCompareDate: (date) => {
			compare?.setCurrent(`Compared with ${formatShortDate(date)}`);
		},
	};
}
