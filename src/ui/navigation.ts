import type { RowLink, View } from "../view.ts";

export interface Navigation {
	/** Opens an address on this site as a new page. */
	go: (address: string) => void;
	/** Changes the current page's address, reopening it only if it now names somewhere else. */
	replace: (address: string) => void;
	/** Changes how the current page is being looked at, in a way that the Back button undoes. */
	step: (address: string) => void;
	/** Puts an open row in the address. The Back button closes it, however many rows were looked at. */
	openRow: (line: number) => void;
	/** Shows a file from the visitor's own computer on this page, in place of the one it was for. */
	useFile: (file: File) => void;
	/** Takes the open row out of the address again. */
	closeRow: (line: number) => void;
}

export interface Screen {
	element: HTMLElement;
	/** Goes to a row. Called when only the end of the address changes. */
	goToRow?: (link?: RowLink) => void;
	/**
	 * Shows the same page as it was, or will be, after the Back or Forward button. Returns false if it
	 * has to be opened again for that.
	 */
	restore?: (view: View, link?: RowLink) => boolean;
	close: () => void;
}
