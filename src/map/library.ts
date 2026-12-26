/** MapLibre GL JS, from our own copy of it. It is large, so this is only imported to open a map. */
import workerUrl from "../../vendor/maplibre-gl/maplibre-gl-worker.mjs?url";
import {
	Map as MapView,
	NavigationControl,
	Popup,
	setWorkerUrl,
} from "../../vendor/maplibre-gl/maplibre-gl.mjs";
import "../../vendor/maplibre-gl/maplibre-gl.css";

setWorkerUrl(workerUrl);

export const library = { MapView, NavigationControl, Popup };
export type MapLibrary = typeof library;
