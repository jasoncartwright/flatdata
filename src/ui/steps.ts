/** Decides which changes to a table the Back button should undo one at a time. */

/** Changes made by typing in the same box, with no longer pause than this, are undone together. */
const TYPING_STEP_MS = 1000;

/** Says that a change came from typing. */
export interface Typing {
	/** Tells one box from another. */
	box: string;
	/** Whether everything in the box was deleted. That is always undone by itself. */
	isEmptied: boolean;
}

export interface Steps {
	/** Whether a change is a new step, rather than more of the last one. */
	isNew: (typing?: Typing, now?: number) => boolean;
	/** Makes the next change a new step, whatever it is. */
	end: () => void;
}

export function createSteps(): Steps {
	let last: { box: string; at: number } | undefined;
	return {
		isNew: (typing, now = performance.now()) => {
			const isMore =
				typing !== undefined &&
				!typing.isEmptied &&
				typing.box === last?.box &&
				now - last.at <= TYPING_STEP_MS;
			last = typing && { box: typing.box, at: now };
			return !isMore;
		},
		end: () => {
			last = undefined;
		},
	};
}
