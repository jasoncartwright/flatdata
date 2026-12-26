/** The bar shown while a file downloads. */
import { formatBytes, h } from "./dom.ts";

export interface Loading {
	element: HTMLElement;
	update: (bytes: number, total?: number) => void;
}

export function createLoading(): Loading {
	const status = h("p", { role: "status" }, "Loading…");
	// With no value it moves from side to side, for when nobody knows how long is left.
	const bar = h("progress", { max: 1, "aria-label": "Loading the file" });
	const amount = h("p", { class: "amount" });
	return {
		element: h("div", { class: "loading is-file" }, status, bar, amount),
		update: (bytes, total) => {
			if (bytes === total) {
				// Reading the rows of a big file takes a moment too.
				status.textContent = "Opening…";
				bar.removeAttribute("value");
				amount.textContent = formatBytes(bytes);
			} else if (total === undefined || bytes > total) {
				bar.removeAttribute("value");
				amount.textContent = formatBytes(bytes);
			} else {
				bar.value = bytes / total;
				amount.textContent = `${formatBytes(bytes)} of ${formatBytes(total)}`;
			}
		},
	};
}
