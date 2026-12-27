/** What is in a spreadsheet, whichever program it came from. */
import type { Cell } from "./tables.ts";

/** Cells joined into one, by row and column, counting from 0. */
export interface Merge {
	top: number;
	left: number;
	bottom: number;
	right: number;
}

export interface Sheet {
	name: string;
	rows: Array<Array<Cell>>;
	merges: Array<Merge>;
}

export const MAX_ROWS = 1_048_576;
export const MAX_COLUMNS = 16_384;
export const NOT_A_SPREADSHEET = "It's a zip file, but not a spreadsheet that can be read.";
/** Spreadsheets only show this many figures, and hide the rounding errors beyond them. */
const FIGURES = 15;

export function roundOff(value: number): number {
	return Number(value.toPrecision(FIGURES));
}

function pad(value: number): string {
	return String(value).padStart(2, "0");
}

export function writeDuration(seconds: number): string {
	return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}
