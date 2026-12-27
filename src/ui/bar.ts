/**
 * The bar across the top of every page but the home page. The path on the left chooses the file, and
 * the buttons on the right choose its version and what to compare it with.
 */
import type { DataFile, Owner, Place } from "../sources/source.ts";
import { PREVIOUS, viewAddress } from "../view.ts";
import type { View } from "../view.ts";
import { getToken } from "../sources/tokens.ts";
import { showAccess } from "./access.ts";
import { formatBytes, formatShortDate, h, timeTag } from "./dom.ts";
import { moreButton } from "./more.ts";
import type { MoreAction } from "./more.ts";
import { createPicker } from "./picker.ts";
import type { Picker } from "./picker.ts";
import type { ListSettings, Notes, Page } from "./picker-list.ts";
import { comparisonLoader, versionLoader } from "./version-menus.ts";

export interface BarSettings {
	getView: () => View;
	go: (to: string) => void;
	notes?: Notes;
	/** What else can be done with the file, for where there is only room for one button. */
	getActions?: () => Array<HTMLButtonElement>;
}

export interface Bar {
	element: HTMLElement;
	/** Shows a version by its date, once that is known, in place of its ID. */
	setVersionDate: (date: string) => void;
	setCompareDate: (date: string) => void;
	/** Shows better names than the address gave. */
	setNames: (title: string, path: string) => void;
	/** Adds which file is open in a zip file, with a menu of the others. */
	setZipped: (name: string, files: Array<DataFile>) => void;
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

/** Lists files in a menu. */
function fileOptions(files: Array<DataFile>): Page["options"] {
	return files.map(({ address, path, size }) => ({
		id: address,
		label: path,
		detail: size === undefined ? "" : formatBytes(size),
	}));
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

function filePart(
	{ site, path, address, listFiles }: Place,
	go: BarSettings["go"],
): Pick<Picker, "element" | "setCurrent"> {
	if (!listFiles) {
		const element = h("span", { class: "file-name" }, ...pathParts(path ?? ""));
		return {
			element,
			setCurrent: (...current) => {
				element.replaceChildren(...current);
			},
		};
	}
	const load = async (): Promise<Page> => {
		const { files, isPartial, isOrdered = false } = await listFiles();
		return {
			options: fileOptions(isOrdered ? files : sortFiles(files)),
			note: isPartial ? PARTIAL_LIST : "",
		};
	};
	return createPicker({
		site,
		name: "File",
		current: pathParts(path ?? ""),
		list: {
			name: "Files",
			currentId: address,
			searchLabel: "Find a file",
			moreLabel: "Load more",
			load,
			choose: go,
		},
	});
}

function refList(
	{ address, listRefs }: Place,
	{ getView, go }: BarSettings,
): ListSettings | undefined {
	if (!listRefs) {
		return undefined;
	}
	const load = async (page: number): Promise<Page> => {
		const { refs, hasMore } = await listRefs(page);
		return {
			options: refs.map(({ name, kind, address: id }) => ({ id, label: name, detail: kind })),
			more: hasMore ? async () => await load(page + 1) : undefined,
		};
	};
	return {
		name: "Branches and tags",
		currentId: address,
		searchLabel: "Find a branch or tag",
		moreLabel: "Load more",
		load: async () => await load(1),
		choose: (to) => {
			// Versions belong to the branch they were chosen on.
			go(viewAddress(to, { ...getView(), version: undefined, compare: undefined }));
		},
	};
}

function versionPicker(place: Place, settings: BarSettings): Picker | undefined {
	const { site, address, ref, path } = place;
	const { getView, go, notes } = settings;
	const { version } = getView();
	const refs = refList(place, settings);
	const load = path === undefined ? undefined : versionLoader(place);
	if (!load) {
		return (
			refs && createPicker({ site, name: "Branch", current: [ref ?? "Default branch"], list: refs })
		);
	}
	const newest = ref === undefined ? ["Latest", wide(" version")] : [`Latest on ${ref}`];
	const picker = createPicker({
		site,
		name: "Version",
		current: version === undefined ? newest : [version.slice(0, SHORT_ID)],
		list: {
			name: "Versions",
			isTitled: true,
			currentId: version ?? "",
			searchLabel: "Find a version",
			moreLabel: "Search older versions",
			notes,
			load,
			choose: (id) => {
				go(viewAddress(address, { ...getView(), version: id === "" ? undefined : id }));
			},
		},
		second: refs && {
			name: ref === undefined ? "Branch" : "Branch or tag",
			current: ref ?? "Default",
			backLabel: "Back to versions",
			list: refs,
		},
	});
	picker.element.classList.toggle("is-set", version !== undefined);
	return picker;
}

function comparePicker(place: Place, settings: BarSettings): Picker | undefined {
	const { site, address } = place;
	const { getView, go, notes } = settings;
	const { version, compare } = getView();
	const choose = (id?: string): void => {
		go(viewAddress(address, { ...getView(), compare: id, only: undefined }));
	};
	const load = comparisonLoader(place, version);
	if (!load) {
		return undefined;
	}
	const picker = createPicker({
		site,
		name: "Compare",
		current: compare === undefined ? ["Compare"] : comparedWith(compare),
		list: {
			name: "Compare with",
			isTitled: true,
			currentId: compare,
			searchLabel: "Find a version to compare with",
			moreLabel: "Search older versions",
			notes,
			load,
			choose,
		},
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

function slash(): HTMLElement {
	return h("span", { class: "slash", "aria-hidden": "true" }, "/");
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
	const { access, path, title, homeAddress, site, webUrl } = place;
	const accessButton = h("button", { type: "button", class: "access" }, "Token in use");
	accessButton.addEventListener("click", () => {
		if (access) {
			showAccess(access, site);
		}
	});
	const home = { class: "repo", href: homeAddress, title };
	const name = wide(title);
	const file = path === undefined ? undefined : filePart(place, settings.go);
	const owner = [
		h("a", home, name, h("span", { class: "narrow", "aria-hidden": "true" }, "…")),
		slash(),
	];
	const crumbs =
		file === undefined ? [h("a", home, title)] : [...(place.file ? [] : owner), file.element];
	const version = versionPicker(place, settings);
	const compare = path === undefined ? undefined : comparePicker(place, settings);
	const tools = [version, compare].flatMap((picker) => (picker ? [picker.element] : []));
	const href = webUrl?.(settings.getView().version);
	const getGroups = (): Array<Array<MoreAction>> => [
		[
			...(version
				? [{ label: "Version", detail: version.getCurrent(), button: version.button }]
				: []),
			...(compare ? [{ label: "Compare", button: compare.button }] : []),
		],
		(settings.getActions?.() ?? [])
			.filter(({ hidden }) => !hidden)
			.map((button) => ({ label: button.textContent, button })),
	];
	const more =
		path === undefined
			? []
			: [
					moreButton(
						getGroups,
						href === undefined ? undefined : { href, label: `View on ${site}` },
					),
				];
	const trail = h("div", { class: "crumbs" }, ...crumbs);
	const element = h(
		"header",
		{ class: more.length === 0 ? "bar" : "bar has-more" },
		brand(),
		trail,
		...(tools.length === 0 ? [] : [h("div", { class: "tools" }, ...tools)]),
		...(access && getToken(access.host) !== undefined ? [accessButton] : []),
		...(href === undefined ? [] : [sourceLink(href, site)]),
		...more,
	);
	return {
		element,
		setVersionDate: (date) => {
			version?.setCurrent(timeTag(date, formatShortDate(date)));
		},
		setCompareDate: (date) => {
			compare?.setCurrent("Compared with ", timeTag(date, formatShortDate(date)));
		},
		setNames: (newTitle, newPath) => {
			name.textContent = newTitle;
			file?.setCurrent(h("strong", {}, newPath));
		},
		setZipped: (zipped, files) => {
			const picker = createPicker({
				site,
				name: "File in the zip file",
				current: pathParts(zipped),
				list: {
					name: "Files in the zip file",
					currentId: files.find((item) => item.path === zipped)?.address,
					searchLabel: "Find a file",
					moreLabel: "Load more",
					load: async () => await Promise.resolve({ options: fileOptions(files) }),
					choose: settings.go,
				},
			});
			trail.append(slash(), picker.element);
		},
	};
}
