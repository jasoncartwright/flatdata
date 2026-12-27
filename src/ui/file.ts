/** The page for one file, open as a table. */
import { openData } from "../data/client.ts";
import type { DataClient } from "../data/client.ts";
import type { ComparisonSummary } from "../data/compare.ts";
import { FORMAT_NAMES, formatOf } from "../data/format.ts";
import type { LoadErrorCode, OpenedZip, Reply, TabInfo } from "../data/protocol.ts";
import type { DataFile, Neighbours, Place, Version } from "../sources/source.ts";
import { hideQuery, readAddress } from "../sources/local.ts";
import { parseRowLink, PREVIOUS, readingFor, rowHash, viewAddress } from "../view.ts";
import type { RowLink, View } from "../view.ts";
import { getToken } from "../sources/tokens.ts";
import { accessButton } from "./access.ts";
import { sortFiles, topBar } from "./bar.ts";
import { changesStrip } from "./changes.ts";
import { formatCount, formatDate, formatNumber, formatSizeChange, h, timeTag } from "./dom.ts";
import { showEmbed } from "./embed-dialog.ts";
import { fileLinks } from "./files.ts";
import { createHistory } from "./history.ts";
import { createLoading } from "./loading.ts";
import { listMessage, loadMessage, messagePanel, retryButton } from "./messages.ts";
import type { Navigation, Screen } from "./navigation.ts";
import { closeMenus } from "./menu.ts";
import { chooseButton } from "./own-file.ts";
import { closePanel } from "./panel.ts";
import { asideMenu, sheetStrips } from "./sheets.ts";
import { skipLink } from "./skip.ts";
import { createSteps } from "./steps.ts";
import type { Typing } from "./steps.ts";
import { createTable, TABLE_ID } from "./table.ts";
import type { TableHandle } from "./table.ts";
import { versionListsOf } from "./version-lists.ts";

/** Says so when the table isn't all of the file. */
function partStrips({ rowCount, totalRows, leftOut = [] }: TabInfo): Array<HTMLElement> {
	const texts = [
		...(totalRows === undefined
			? []
			: [
					`This file is too big to load in full, so these are the first ${formatNumber(rowCount)} of its ${formatCount(totalRows, "row")}. Searches, filters, maps and downloads only cover those.`,
				]),
		...(leftOut.length === 0
			? []
			: [
					`Not shown, as ${leftOut.length === 1 ? "it holds" : "they hold"} pictures or other binary data: ${leftOut.join(", ")}`,
				]),
	];
	return texts.map((text) => h("p", { class: "strip" }, text));
}

/** Which version this is, and where Flat's Action fetched it from. */
function versionStrip({ date, message, sizeChange, source }: Version): HTMLElement {
	const parts = [
		h("span", {}, "Version from ", timeTag(date, formatDate(date))),
		h("span", { class: "version-message" }, message),
		...(sizeChange === undefined ? [] : [h("span", {}, formatSizeChange(sizeChange))]),
		...(source === undefined
			? []
			: [h("a", { href: source, target: "_blank", rel: "noopener noreferrer" }, "Data source")]),
	];
	return h("p", { class: "strip" }, ...parts);
}

function fileNameOf(path: string): string {
	const name = path.split("/").at(-1) ?? path;
	return name.replace(/\.[^.]+(?:\.gz)?$/iu, "") || "data";
}

export function renderFile(
	place: Place,
	path: string,
	start: View,
	navigation: Navigation,
): Screen {
	const { site, address, access, listFiles, findVersion, readNames, blockedHelp } = place;
	let view = start;
	let table: TableHandle | undefined;
	let client: DataClient | undefined;
	let tabs: Array<TabInfo> = [];
	let current = 0;
	let isOpen = true;
	let refreshChanges: (() => void) | undefined;
	let size: number | undefined;
	const reading = readingFor(place.format ?? formatOf(path), start);
	const { format } = reading;
	/** The file that the rows are from, which can be inside the one at the address. */
	let openPath = path;
	let fileName = fileNameOf(path);
	const lists = versionListsOf(place);
	const history =
		format &&
		lists &&
		createHistory({
			place,
			lists,
			reading,
			getView: () => view,
			getTab: () => tabs[current]?.name,
			getSize: () => size,
		});
	const content = h("main", { class: "content is-table" });
	const bar = topBar(place, {
		getView: () => view,
		go: navigation.go,
		notes: history?.notes,
		getActions: () => table?.actions ?? [],
	});
	/** The bar shows the name, but screen readers can go straight to a heading. */
	const heading = h("h1", { class: "unseen" }, path.split("/").at(-1) ?? path);
	const skip = skipLink("Skip to the table", TABLE_ID, () => {
		table?.focus();
	});
	skip.hidden = true;
	const element = h("div", { class: "page" }, skip, bar.element, content);
	const visit = h("a", { class: "button", href: place.webUrl?.(view.version) }, `View on ${site}`);
	const close = (): void => {
		isOpen = false;
		table?.close();
		client?.close();
		history?.close();
		closePanel();
	};

	if (!format && listFiles) {
		const text = `Flat Data opens ${FORMAT_NAMES} files. Choose another file above.`;
		content.append(messagePanel({ title: "Not a data file", text }, visit));
		return { element, close };
	}

	readNames?.()
		.then(({ title, path: name }) => {
			if (isOpen && name !== undefined) {
				fileName = name;
				heading.textContent = name;
				bar.setNames(title, name);
				document.title = `${title}, ${name} - Flat Data`;
			}
		})
		.catch(() => {
			// The file still opens, under a plainer name.
		});

	const loading = createLoading();
	content.append(heading, loading.element);
	const tabBar = h("nav", { class: "tabs", "aria-label": "Lists in this file" });
	const about = h("div", {});
	const changes = h("div", {});

	const steps = createSteps();
	const saveView = (next: View, line?: number, typing?: Typing): void => {
		view = next;
		const save = steps.isNew(typing) ? navigation.step : navigation.replace;
		save(viewAddress(address, view) + rowHash(line));
		refreshChanges?.();
	};

	const stopButton = h(
		"button",
		{ type: "button", class: "button is-small stop" },
		"Stop comparing",
	);
	stopButton.addEventListener("click", () => {
		navigation.go(viewAddress(address, { ...view, compare: undefined }));
	});

	/** Says how the comparison is going, in place of its results. */
	const say = (text: string): void => {
		refreshChanges = undefined;
		changes.replaceChildren(
			h("div", { class: "strip changes" }, h("span", { role: "status" }, text), stopButton),
		);
	};

	/** The version to compare with, once it is known, and how to describe it. */
	let target: { id: string; since: Node | string } | undefined;

	const requestComparison = (): void => {
		if (target) {
			say("Comparing…");
			client?.send({
				type: "compare",
				files: place.fileRequests(target.id),
				tab: current,
				matchBy: view.matchBy,
			});
		}
	};

	const drawTable = (info: TabInfo, comparison?: ComparisonSummary): void => {
		table?.close();
		const next = createTable({
			tab: current,
			info,
			view,
			row: parseRowLink(readAddress(location.href).hash),
			comparison,
			getFileName: () => fileName,
			send: (request) => {
				client?.send(request);
			},
			// Following a row needs all of the file.
			showHistory: info.totalRows === undefined ? history?.showRow : undefined,
			// Nobody else can open a file that is on the visitor's own computer.
			showEmbed: place.file
				? undefined
				: (kind) => {
						showEmbed(
							{
								address,
								view,
								name: openPath.split("/").at(-1) ?? openPath,
								columns: tabs[current]?.columns ?? [],
								hasPlaces: tabs[current]?.hasPlaces ?? false,
								hasToken: access !== undefined && getToken(access.host) !== undefined,
							},
							kind,
						);
					},
			onChange: saveView,
			onOpenRow: navigation.openRow,
			onCloseRow: navigation.closeRow,
		});
		table = next;
		skip.hidden = false;
		content.replaceChildren(
			heading,
			...(tabs.length > 1 ? [tabBar] : []),
			about,
			...sheetStrips(tabs[current] ?? info, (isWhole) => {
				const { version, zipFile, compare, search, tab } = view;
				const isWholeSheet = isWhole || undefined;
				navigation.go(
					viewAddress(address, {
						version,
						zipFile,
						compare,
						search,
						tab,
						isWholeSheet,
						filters: {},
					}),
				);
			}),
			...partStrips(info),
			changes,
			next.element,
		);
	};

	/** What stays the same when looking at different rows, which may not have the same columns. */
	const viewElsewhere = (): View => {
		const { version, compare, search, map } = view;
		return { version, compare, search, map: map === undefined ? undefined : "", filters: {} };
	};

	/** The list that the address names, or the first. */
	const namedTab = (): number =>
		Math.max(
			0,
			tabs.findIndex(({ name }) => name !== undefined && name === view.tab),
		);

	const showTab = (index: number): void => {
		const info = tabs[index];
		if (!info) {
			return;
		}
		current = index;
		const choose = (position: number): void => {
			const { zipFile, isWholeSheet } = view;
			saveView({ ...viewElsewhere(), zipFile, tab: tabs[position]?.name, isWholeSheet });
			showTab(position);
			tabBar.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
		};
		const buttons = tabs.flatMap(({ name = "", rowCount, sheet }, position) => {
			// Sheets that are out of the way only get a tab while they are open.
			if (sheet?.isAside && position !== index) {
				return [];
			}
			const button = h(
				"button",
				{ type: "button", "aria-pressed": position === index ? "true" : "false" },
				name,
				h("span", {}, formatNumber(rowCount)),
			);
			button.addEventListener("click", () => {
				choose(position);
			});
			return [button];
		});
		tabBar.replaceChildren(...buttons, ...asideMenu(tabs, index, choose));
		drawTable(info);
		requestComparison();
	};

	const showComparison = (info: TabInfo, comparison: ComparisonSummary): void => {
		const strip = changesStrip({
			comparison,
			columns: tabs[current]?.columns ?? [],
			since: target?.since ?? "then",
			getView: () => view,
			setOnly: (only) => {
				table?.setOnly(only);
			},
			setMatchBy: (matchBy) => {
				saveView({ ...view, matchBy });
				requestComparison();
			},
			step: (step) => {
				table?.step(step);
			},
			stopButton,
		});
		changes.replaceChildren(strip.element);
		refreshChanges = strip.refresh;
		drawTable(info, comparison);
	};

	const fail = async (code: LoadErrorCode, detail?: string): Promise<void> => {
		let message = loadMessage(code, site);
		if (code === "blocked" && blockedHelp !== undefined) {
			message = { ...message, text: blockedHelp };
		}
		let mayBePrivate = code === "bad_token" || (code === "refused" && access !== undefined);
		if (code === "not_found") {
			// A missing file and a private repository look the same until the site is asked.
			try {
				await listFiles?.();
			} catch (error) {
				message = listMessage(error, site);
				mayBePrivate = true;
			}
		}
		if (place.file) {
			const isWrongKind = code === "web_page" || (code === "unreadable" && !format);
			const text = isWrongKind ? `Flat Data opens ${FORMAT_NAMES} files.` : message.text;
			content.replaceChildren(
				messagePanel({ title: message.title, text }, chooseButton(navigation.useFile)),
			);
			return;
		}
		const text = detail ? `${message.text} The error was: ${detail}` : message.text;
		const token = access && mayBePrivate ? [accessButton(access, site)] : [];
		content.replaceChildren(
			messagePanel({ title: message.title, text }, visit, ...token, retryButton()),
		);
	};

	const toFiles = ({ files }: OpenedZip): Array<DataFile> =>
		sortFiles(
			files.map(({ name, size: bytes }) => ({
				path: name,
				size: bytes,
				address: hideQuery(viewAddress(address, { ...viewElsewhere(), zipFile: name })),
			})),
		);
	const showZipped = (zip: OpenedZip): void => {
		openPath = zip.name ?? path;
		fileName = fileNameOf(openPath);
		if (zip.name !== undefined && (zip.files.length > 1 || view.zipFile !== undefined)) {
			bar.setZipped(zip.name, toFiles(zip));
			document.title = `${zip.name} in ${path} - Flat Data`;
		}
	};
	const chooseZipped = (zip: OpenedZip): void => {
		const { zipFile } = view;
		const text =
			zipFile === undefined ? "In this zip file" : `${zipFile} isn't in this zip file. It has:`;
		content.className = "content";
		content.replaceChildren(
			h("h1", {}, formatCount(zip.files.length, "data file")),
			h("p", {}, text),
			fileLinks(toFiles(zip)),
		);
	};

	const receive = (reply: Reply): void => {
		if (reply.type === "progress") {
			loading.update(reply.bytes, reply.total);
		} else if (reply.type === "loaded") {
			({ tabs, bytes: size } = reply);
			if (reply.zip) {
				showZipped(reply.zip);
			}
			showTab(namedTab());
		} else if (reply.type === "choose") {
			chooseZipped(reply.zip);
		} else if (reply.type === "failed") {
			void fail(reply.code, reply.detail);
		} else if (reply.type === "compared") {
			if (reply.tab === current) {
				showComparison(reply.info, reply.comparison);
			}
		} else if (reply.type === "compare_failed") {
			if (reply.tab === current) {
				say(
					reply.code === "not_found" ||
						reply.code === "no_such_list" ||
						reply.code === "several_files"
						? "The version you're comparing with doesn't have this data."
						: `Couldn't compare. ${loadMessage(reply.code, site).title}.`,
				);
			}
		} else {
			table?.receive(reply);
		}
	};

	/** Asks the site about the version on show, and works out which one to compare it with. */
	const findVersions = async (find: NonNullable<Place["findVersion"]>): Promise<Neighbours> => {
		const { version, compare } = view;
		const found = await find(version);
		if (version !== undefined && found.current) {
			about.replaceChildren(versionStrip(found.current));
			bar.setVersionDate(found.current.date);
		}
		if (compare === PREVIOUS) {
			const { previous } = found;
			target = previous && {
				id: previous.id,
				since: timeTag(previous.date, formatDate(previous.date)),
			};
			if (previous) {
				bar.setCompareDate(previous.date);
			} else {
				say("This is the file's first version, so there is nothing to compare it with.");
			}
		} else if (compare !== undefined) {
			target = { id: compare, since: "that version" };
			const { current: other } = await find(compare);
			if (other) {
				target.since = timeTag(other.date, formatDate(other.date));
				bar.setCompareDate(other.date);
			}
		}
		return found;
	};

	const load = async (): Promise<void> => {
		const { version, compare } = view;
		let shown = version;
		if (findVersion && (version !== undefined || compare !== undefined)) {
			const finding = findVersions(findVersion).catch((error: unknown) => {
				if (compare !== undefined && !target) {
					const { title, text } = listMessage(error, site);
					say(`Couldn't find a version to compare with. ${title}. ${text}`);
				}
				return undefined;
			});
			if (compare !== undefined) {
				// The latest file can lag behind the list of versions, so ask for exactly this one.
				const found = await finding;
				shown ??= found?.current?.id;
			}
		}
		if (isOpen) {
			client = openData(place.file ?? place.fileRequests(shown), reading, receive);
		}
	};
	void load();

	const goToRow = (link?: RowLink): void => {
		if (!link?.isOpen) {
			closePanel();
		}
		table?.goToRow(link);
	};
	const restore = (next: View, link?: RowLink): boolean => {
		if (
			next.version !== view.version ||
			next.zipFile !== view.zipFile ||
			next.compare !== view.compare ||
			next.isWholeSheet !== view.isWholeSheet
		) {
			// These need another version of the file.
			return false;
		}
		const isSameMatch = next.matchBy === view.matchBy;
		view = next;
		steps.end();
		// They may be about rows or choices that are no longer there.
		closeMenus();
		closePanel();
		if (namedTab() !== current) {
			showTab(namedTab());
			return true;
		}
		table?.setView(view, link);
		refreshChanges?.();
		if (!isSameMatch) {
			requestComparison();
		}
		return true;
	};
	return { element, goToRow, restore, close };
}
