/** What to tell people when something can't be shown. */
import { FORMAT_NAMES } from "../data/format.ts";
import type { LoadErrorCode } from "../data/protocol.ts";
import { ListError } from "../sources/api.ts";
import { formatTime, h } from "./dom.ts";

export interface Message {
	title: string;
	text: string;
}

const badToken = (site: string): Message => ({
	title: `${site} didn't accept your token`,
	text: "It may have expired or been deleted. Add a new one, or remove it to open public files.",
});

export function listMessage(
	error: unknown,
	site: string,
	kind: "repository" | "owner" = "repository",
): Message {
	const code = error instanceof ListError ? error.code : "unavailable";
	const { thing = "Repository", isPublicOnly = false } = error instanceof ListError ? error : {};
	if (code === "not_found") {
		return kind === "owner"
			? { title: "Nobody by that name", text: `Check the spelling, or look for them on ${site}.` }
			: {
					title: `${thing} not found`,
					text: isPublicOnly
						? "Check the address, and that it's public. Private ones can't be opened from here."
						: "Check the spelling. If it's private, you can open it with an access token.",
				};
	}
	if (code === "bad_token") {
		return badToken(site);
	}
	if (code === "rate_limited") {
		const retryAt = error instanceof ListError ? error.retryAt : undefined;
		const when = retryAt ? `after ${formatTime(retryAt)}` : "later";
		if (isPublicOnly) {
			return {
				title: `${site} limit reached`,
				text: `${site} limits how much you can load without signing in. Try again ${when}.`,
			};
		}
		return {
			title: `${site} limit reached`,
			text: `${site} limits how many lists of files and versions you can load in an hour. Try again ${when}, or use an access token to get a much higher limit. Links straight to a file still work.`,
		};
	}
	return {
		title: `${site} didn't answer`,
		text: `Check your connection and try again. ${site} may also be having problems.`,
	};
}

export function loadMessage(code: LoadErrorCode, site: string): Message {
	const messages: Record<LoadErrorCode, Message> = {
		not_found: {
			title: "File not found",
			text: "It may have been moved, renamed or deleted, or it isn't in this version.",
		},
		blocked: {
			title: `Couldn't read the file from ${site}`,
			text: `Either ${site} didn't answer, or it doesn't let other websites read its files. Flat Data runs in your browser, so it can only open files from sites that allow it. If you can download the file, you can open it from your device on the home page.`,
		},
		refused: {
			title: `${site} refused the request`,
			text: "The file may need you to sign in, or the site may be limiting how often you can ask.",
		},
		bad_token: badToken(site),
		too_large: {
			title: "File too large",
			text: "Flat Data opens files up to 100 MB, which for a zipped file or a spreadsheet is its size once unzipped. It can open the start of most Parquet files that are bigger than that.",
		},
		too_large_to_compare: {
			title: "File too large to compare",
			text: "Only the start of a Parquet file this big is loaded, so its versions can't be compared.",
		},
		unreadable: { title: "File can't be read", text: "Its contents don't match its file type." },
		web_page: {
			title: "That's a web page",
			text: "Flat Data needs the address of the data file itself. Look for a download or export link on the page.",
		},
		stored_elsewhere: {
			title: "File is in Git LFS",
			text: "The repository only holds a pointer to this file, and Flat Data can't follow those yet.",
		},
		old_excel: {
			title: "This kind of Excel file can't be opened",
			text: "It's either locked with a password or in the older .xls format. Saving it as .xlsx without a password would let it open here.",
		},
		locked: {
			title: "This file has a password",
			text: "Flat Data can't open files that are locked. If you know the password, unlock the file, then open it from your device on the home page.",
		},
		nothing_in_zip: {
			title: "No data files in this zip file",
			text: `It has no ${FORMAT_NAMES} files.`,
		},
		no_places: {
			title: "No places in this file",
			text: "It has no places, routes or areas. Some KML files only hold pictures or a link to another file, which Flat Data can't show.",
		},
		several_files: {
			title: "This zip file holds several files",
			text: "One of them has to be chosen.",
		},
		gone: {
			title: "File couldn't be read",
			text: "It may have been changed, moved or deleted since you chose it, or it may be a folder.",
		},
	};
	return messages[code];
}

export function messagePanel({ title, text }: Message, ...actions: Array<Node>): HTMLElement {
	return h(
		"section",
		{ class: "message", role: "status" },
		h("h1", {}, title),
		h("p", {}, text),
		...(actions.length > 0 ? [h("div", { class: "actions" }, ...actions)] : []),
	);
}

export function retryButton(): HTMLButtonElement {
	const button = h("button", { type: "button", class: "button" }, "Try again");
	button.addEventListener("click", () => {
		location.reload();
	});
	return button;
}
