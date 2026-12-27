/** Writes shapes in the same two columns that those in GeoJSON get, which is where the map looks. */
import type { Cell } from "./tables.ts";

export type Position = Array<number>;

export type Shape =
	| { type: "Point"; coordinates: Position }
	| { type: "LineString"; coordinates: Array<Position> }
	| { type: "Polygon"; coordinates: Array<Array<Position>> };

export const SHAPE_COLUMNS = ["geometry.type", "geometry.coordinates"];
/** From what says least about somewhere to what says most. */
const TYPES = ["Point", "LineString", "Polygon"];

function rankOf({ type }: Shape): number {
	return TYPES.indexOf(type);
}

/** Joins shapes of one kind. An area with a point for its label is only an area. */
export function shapeCells(shapes: Array<Shape>): Array<[column: string, cell: Cell]> {
	const rank = Math.max(...shapes.map(rankOf));
	const [first, ...others] = shapes.filter((shape) => rankOf(shape) === rank);
	if (!first) {
		return [];
	}
	const [type, coordinates] =
		others.length === 0
			? [first.type, first.coordinates]
			: [`Multi${first.type}`, [first, ...others].map((shape) => shape.coordinates)];
	return [
		["geometry.type", type],
		["geometry.coordinates", JSON.stringify(coordinates)],
	];
}

/** A line needs two ends, so one that never went anywhere is a point. */
export function lineShape(positions: Array<Position>): Array<Shape> {
	const [first] = positions;
	if (!first) {
		return [];
	}
	return positions.length === 1
		? [{ type: "Point", coordinates: first }]
		: [{ type: "LineString", coordinates: positions }];
}
