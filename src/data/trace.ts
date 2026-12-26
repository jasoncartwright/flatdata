/**
 * Finds when something changed in a long list of versions without looking at each one. It checks
 * at wider and wider gaps until it meets a difference, then halves the gap to find exactly where.
 * A change that was undone between two checks is missed, which the page says.
 */

/** Says what was there at a position, counting back from 0. Nothing means past the last one. */
export type Look = (position: number) => Promise<string | undefined>;

/**
 * Can swap the position about to be looked at for one that costs less. It has to be past newer, and
 * before older when there is one.
 */
export type Prefer = (wanted: number, newer: number, older?: number) => number;

export interface Step {
	/** The oldest position that still holds what the start did. */
	newer: number;
	/** The one before it, which held something else. Absent when there are no more. */
	older?: number;
}

export async function findNextChange(
	look: Look,
	from: number,
	prefer: Prefer = (wanted) => wanted,
): Promise<Step> {
	const state = await look(from);
	let newer = from;
	let gap = 1;
	let older = prefer(from + gap, from);
	while ((await look(older)) === state) {
		newer = older;
		gap *= 2;
		older = prefer(newer + gap, newer);
	}
	while (older - newer > 1) {
		const middle = prefer(Math.floor((newer + older) / 2), newer, older);
		if ((await look(middle)) === state) {
			newer = middle;
		} else {
			older = middle;
		}
	}
	return (await look(older)) === undefined ? { newer } : { newer, older };
}

/** Looks at every position in turn, for a short list. */
export const checkEach: Prefer = (_wanted, newer) => newer + 1;

/**
 * Versions are listed a page at a time, and sites limit how many pages can be loaded. This looks at
 * the edges of the pages already here before going to another one.
 */
export function preferPages(size: number, isLoaded: (page: number) => boolean): Prefer {
	const pageOf = (position: number): number => Math.floor(position / size) + 1;
	return (wanted, newer, older = Infinity) => {
		if (isLoaded(pageOf(wanted))) {
			return wanted;
		}
		const end = pageOf(newer) * size - 1;
		if (end > newer && end < older) {
			return end;
		}
		const start = (pageOf(older) - 1) * size;
		return start > newer && start < older && isLoaded(pageOf(older)) ? start : wanted;
	};
}
