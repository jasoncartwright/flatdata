/** The parts of MapLibre GL JS that Flat Data uses. */
export type LngLat = [lng: number, lat: number];
export type Bounds = [southWest: LngLat, northEast: LngLat];

export interface Geometry {
	type: string;
	coordinates: unknown;
}

export interface Feature {
	type: "Feature";
	geometry: Geometry;
	properties: Record<string, string | number | boolean | undefined>;
}

export interface FeatureCollection {
	type: "FeatureCollection";
	features: Array<Feature>;
}

export interface Point {
	x: number;
	y: number;
}

export interface MapMouseEvent {
	point: Point;
	lngLat: { lng: number; lat: number };
}

export interface GeoJSONSource {
	setData: (data: FeatureCollection) => void;
}

interface FitOptions {
	padding?: number;
	maxZoom?: number;
}

export interface MapOptions {
	container: HTMLElement;
	style: string;
	bounds?: Bounds;
	fitBoundsOptions?: FitOptions;
	attributionControl?: { compact?: boolean };
	cooperativeGestures?: boolean;
	dragRotate?: boolean;
	pitchWithRotate?: boolean;
	touchPitch?: boolean;
}

export class Map {
	constructor(options: MapOptions);
	on(type: "click" | "mousemove", listener: (event: MapMouseEvent) => void): unknown;
	on(type: "style.load" | "error" | "mouseout", listener: () => void): unknown;
	addControl(control: NavigationControl, position?: "top-right"): this;
	addSource(id: string, source: { type: "geojson"; data: FeatureCollection }): this;
	addLayer(layer: Record<string, unknown>): this;
	getSource(id: string): GeoJSONSource | undefined;
	getBounds(): { contains: (point: LngLat) => boolean };
	getCanvas(): HTMLCanvasElement;
	fitBounds(bounds: Bounds, options?: FitOptions): this;
	easeTo(options: { center: LngLat }): this;
	queryRenderedFeatures(
		area: [[number, number], [number, number]],
		options: { layers: Array<string> },
	): Array<Feature>;
	remove(): void;
}

export class NavigationControl {
	constructor(options?: { showCompass?: boolean });
}

export class Popup {
	constructor(options?: { offset?: number; maxWidth?: string; focusAfterOpen?: boolean });
	setLngLat(point: LngLat): this;
	setDOMContent(content: Node): this;
	addTo(map: Map): this;
	remove(): this;
}

export function setWorkerUrl(url: string): void;
