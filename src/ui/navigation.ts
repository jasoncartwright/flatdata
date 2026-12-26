export interface Navigation {
	/** Opens an address on this site as a new page. */
	go: (address: string) => void;
	/** Changes the current page's address, reopening it only if it now names somewhere else. */
	replace: (address: string) => void;
}

export interface Screen {
	element: HTMLElement;
	/** Goes to a row, counting from 1. Called when only the end of the address changes. */
	goToLine?: (line?: number) => void;
	close: () => void;
}
