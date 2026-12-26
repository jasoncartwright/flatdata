/**
 * Finds when something changed in a long list of versions without looking at each one. It checks
 * at wider and wider gaps until it meets a difference, then halves the gap to find exactly where.
 * A change that was undone between two checks is missed, which the page says.
 */

/** Says what was there at a position, counting back from 0. Nothing means past the last one. */
export type Look = (position: number) => Promise<string | undefined>;

export interface Step {
	/** The oldest position that still holds what the start did. */
	newer: number;
	/** The one before it, which held something else. Absent when there are no more. */
	older?: number;
}

export async function findNextChange(look: Look, from: number): Promise<Step> {
	const state = await look(from);
	let newer = from;
	let gap = 1;
	let older = from + gap;
	while ((await look(older)) === state) {
		newer = older;
		gap *= 2;
		older += gap;
		// Asking for the one after as well saves waiting for it.
		look(older + gap * 2).catch(() => undefined);
	}
	while (older - newer > 1) {
		const middle = Math.floor((newer + older) / 2);
		if ((await look(middle)) === state) {
			newer = middle;
		} else {
			older = middle;
		}
	}
	return (await look(older)) === undefined ? { newer } : { newer, older };
}
