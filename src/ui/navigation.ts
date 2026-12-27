import type { View } from "../view.ts";

export interface Navigation {
	/** Opens an address on this site as a new page. */
	go: (address: string) => void;
	/** Changes the current page's address, reopening it only if it now names somewhere else. */
	replace: (address: string) => void;
	/** Changes how the current page is being looked at, in a way that the Back button undoes. */
	step: (address: string) => void;
}

export interface Screen {
	element: HTMLElement;
	/** Goes to a row, counting from 1. Called when only the end of the address changes. */
	goToLine?: (line?: number) => void;
	/**
	 * Shows the same page as it was, or will be, after the Back or Forward button. Returns false if it
	 * has to be opened again for that.
	 */
	restore?: (view: View, line?: number) => boolean;
	close: () => void;
}
