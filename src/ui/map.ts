/** The map beside the table. It shows where the rows are, and picks one out in both places. */
import type {
	Bounds,
	Feature,
	FeatureCollection,
	LngLat,
	Map as MapView,
	MapMouseEvent,
	Popup,
} from "../../vendor/maplibre-gl/maplibre-gl.mjs";
import type { MapLibrary } from "../map/library.ts";
import { isEmpty } from "../data/columns.ts";
import type { Column } from "../data/columns.ts";
import { placesSetting } from "../data/places.ts";
import type { PlaceColumns } from "../data/places.ts";
import type { Reply, RowPlace } from "../data/protocol.ts";
import type { Cell } from "../data/tables.ts";
import { formatCount, formatNumber, h, linked } from "./dom.ts";
import { menuButton } from "./menu.ts";
import { titleOf } from "./row-details.ts";

const STYLE = "https://maptiles.opencommons.uk/styles/bright";
const ROWS = "rows";
const MARKED = "marked";
const ROW_LAYERS = ["rows-area", "rows-line", "rows-point"];
const FIT = { padding: 40, maxZoom: 14 };
/** How near a click has to be to a point, in pixels. Fingers are less exact than this suggests. */
const REACH = 4;
const MAX_FACTS = 3;
/** On phones the map is only tall enough for a small card. */
const SHORT_MAP = 360;
const MAX_FACT_LENGTH = 140;
const USEFUL = /address|street|postcode|zip|town|city|place|description/iu;
const LINK = /^(?:https?:\/\/|[^\s@]+@[^\s@]+$)/iu;

/**
 * The map keeps its light colours in dark mode, so these don't change either. Only rows that changed
 * are blue, to match the count above the table, as a blue dot usually means "you are here".
 */
const BLUE = "#1f56c9";
const RED = "#c8321f";
const GREEN = "#0b8a50";
const GREY = "#7a828f";
const INK = "#16181d";

type PlacesReply = Extract<Reply, { type: "places" }>;

interface MapSettings {
	columns: Array<Column>;
	/** Set in someone else's page, where scrolling past the map shouldn't zoom it. */
	isEmbedded: boolean;
	/** Called with the columns to use instead. */
	choose: (setting: string) => void;
	/** Called when a row is clicked on the map. */
	pick: (index: number) => void;
	/** Shows everything in a row. */
	open: (index: number) => void;
}

export interface MapPane {
	element: HTMLElement;
	show: (reply: PlacesReply, shouldFit: boolean) => void;
	/** Marks a row, and brings it into view. */
	select: (index: number) => void;
	/** Marks the row being pointed at in the table. */
	point: (index?: number) => void;
	/** Says what a row is, beside its place on the map. */
	describe: (index: number, row: Array<Cell>) => void;
	close: () => void;
}

function forEachPosition(coordinates: unknown, visit: (position: LngLat) => void): void {
	if (Array.isArray(coordinates)) {
		const list: Array<unknown> = coordinates;
		const [lng, lat] = list;
		if (typeof lng === "number" && typeof lat === "number") {
			visit([lng, lat]);
		} else {
			for (const part of list) {
				forEachPosition(part, visit);
			}
		}
	}
}

function boundsOf(places: Array<RowPlace>): Bounds | undefined {
	let [west, south, east, north] = [180, 90, -180, -90];
	for (const { geometry } of places) {
		forEachPosition(geometry.coordinates, ([lng, lat]) => {
			west = Math.min(west, lng);
			south = Math.min(south, lat);
			east = Math.max(east, lng);
			north = Math.max(north, lat);
		});
	}
	return west > east
		? undefined
		: [
				[west, south],
				[east, north],
			];
}

/** The middle of a shape, or the point itself. */
function centreOf(place: RowPlace): LngLat | undefined {
	const bounds = boundsOf([place]);
	return bounds && [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2];
}

function collect(features: Array<Feature>): FeatureCollection {
	return { type: "FeatureCollection", features };
}

const isType = (type: string): Array<unknown> => [
	"match",
	["geometry-type"],
	[type, `Multi${type}`],
	true,
	false,
];

const radius = (low: number, high: number): Array<unknown> => [
	"interpolate",
	["linear"],
	["zoom"],
	2,
	low,
	12,
	high,
];

function addLayers(map: MapView): void {
	const change = ["get", "change"];
	const colour = [
		"match",
		change,
		"added",
		GREEN,
		"removed",
		RED,
		"changed",
		BLUE,
		"same",
		GREY,
		RED,
	];
	for (const source of [ROWS, MARKED]) {
		const isMarked = source === MARKED;
		// When versions are compared, the colour says what happened to the row, so it is kept.
		const isPick = ["==", ["get", "mark"], "selected"];
		const isPlainPick = ["all", isPick, ["==", change, ""]];
		const isComparedPick = ["all", isPick, ["!=", change, ""]];
		const paint = isMarked ? ["case", isPlainPick, INK, colour] : colour;
		map.addSource(source, { type: "geojson", data: collect([]) });
		map.addLayer({
			id: `${source}-area`,
			type: "fill",
			source,
			filter: isType("Polygon"),
			paint: { "fill-color": paint, "fill-opacity": isMarked ? 0.35 : 0.2 },
		});
		map.addLayer({
			id: `${source}-line`,
			type: "line",
			source,
			filter: ["!", isType("Point")],
			paint: { "line-color": paint, "line-width": isMarked ? 3 : 1.5 },
		});
		map.addLayer({
			id: `${source}-point`,
			type: "circle",
			source,
			filter: isType("Point"),
			// Rows that changed go on top of those that didn't.
			layout: { "circle-sort-key": ["match", change, "same", 0, 1] },
			paint: {
				"circle-color": paint,
				"circle-radius": isMarked ? radius(7, 10) : radius(3.5, 7),
				"circle-stroke-color": ["case", isComparedPick, INK, "#fff"],
				"circle-stroke-width": isMarked ? 2.5 : 1,
			},
		});
	}
}

/** The few values that say most about a row, leaving out links and where it is. */
function factsOf(
	columns: Array<Column>,
	row: Array<Cell>,
	title: string | undefined,
	used?: PlaceColumns,
): Array<[name: string, value: string]> {
	const isUsed = (name: string): boolean => {
		if (used?.kind === "pair") {
			return name === used.lat || name === used.lng;
		}
		return used?.kind === "shape" ? name.startsWith(`${used.column}.`) : name === used?.column;
	};
	const facts = columns.flatMap(({ name, constant }, index): Array<[string, string]> => {
		const cell = row[index];
		const value = isEmpty(cell) ? "" : String(cell).trim();
		const isSaid =
			value === "" || constant !== undefined || value === title || name === "slug" || isUsed(name);
		return isSaid || value.length > MAX_FACT_LENGTH || LINK.test(value) ? [] : [[name, value]];
	});
	const useful = facts.filter(([name]) => USEFUL.test(name));
	return [...useful, ...facts.filter((fact) => !useful.includes(fact))];
}

function describeColumns(used: PlaceColumns | undefined): string {
	if (!used) {
		return "Choose columns";
	}
	return used.kind === "pair" ? `${used.lat}, ${used.lng}` : used.column;
}

function columnSelect(columns: Array<Column>, label: string, chosen?: string): HTMLSelectElement {
	return h(
		"select",
		{ "aria-label": label },
		...columns.map(({ name }) => h("option", { value: name, selected: name === chosen }, name)),
	);
}

/** The button that says which columns the map uses, and changes them. */
function columnsButton(
	columns: Array<Column>,
	getUsed: () => PlaceColumns | undefined,
	choose: (setting: string) => void,
): HTMLButtonElement {
	const button = h("button", {
		type: "button",
		class: "button is-small",
		title: "Choose the columns that say where each row is",
	});
	return menuButton(button, "Location columns", (close) => {
		const used = getUsed();
		const pair = used?.kind === "pair" ? used : undefined;
		const single = used?.kind === "single" ? used : undefined;
		const latitude = columnSelect(columns, "Latitude", pair?.lat ?? single?.column);
		const longitude = columnSelect(columns, "Longitude", pair?.lng ?? single?.column);
		const isLngFirst = h("input", { type: "checkbox", checked: single?.isLngFirst });
		const order = h("label", {}, isLngFirst, "Longitude comes first");
		const refresh = (): void => {
			order.hidden = latitude.value !== longitude.value;
		};
		latitude.addEventListener("change", refresh);
		longitude.addEventListener("change", refresh);
		refresh();
		const apply = h("button", { type: "button", class: "button is-primary" }, "Show on the map");
		apply.addEventListener("click", () => {
			const [lat, lng] = [latitude.value, longitude.value];
			choose(
				placesSetting(
					lat === lng
						? { kind: "single", column: lat, isLngFirst: isLngFirst.checked }
						: { kind: "pair", lat, lng },
				),
			);
			close();
		});
		return [
			h(
				"div",
				{ class: "map-columns" },
				h("p", {}, "Choose the same column twice if it holds both."),
				h("div", {}, h("span", {}, "Latitude"), latitude),
				h("div", {}, h("span", {}, "Longitude"), longitude),
				order,
				apply,
			),
		];
	});
}

export function createMap({ columns, isEmbedded, choose, pick, open }: MapSettings): MapPane {
	let map: MapView | undefined;
	let popup: Popup | undefined;
	let library: MapLibrary | undefined;
	let latest: PlacesReply | undefined;
	let placesByIndex = new Map<number, RowPlace>();
	let isStyled = false;
	let isCompared = false;
	let isClosed = false;
	let selected = -1;
	let pointed: number | undefined;
	/** The rows that were under the last click, as several can be in the same place. */
	let together: Array<number> = [];

	const container = h("div", { class: "map-canvas" });
	const notice = h("p", { class: "map-notice", role: "status" }, "Loading the map…");
	const button = columnsButton(columns, () => latest?.columns, choose);
	button.hidden = isEmbedded;
	const missing = h("span", { role: "status" });
	const info = h("div", { class: "map-info" }, button, missing);
	info.hidden = true;
	const element = h(
		"section",
		{ class: "map", "aria-label": "Map of these rows" },
		container,
		info,
		notice,
	);

	const say = (text: string): void => {
		notice.textContent = text;
		notice.hidden = text === "";
	};

	const changeOf = ({ change }: RowPlace): string => change ?? (isCompared ? "same" : "");

	const drawMarks = (): void => {
		const wanted = [
			...(pointed === undefined || pointed === selected ? [] : [{ index: pointed, mark: "" }]),
			{ index: selected, mark: "selected" },
		];
		const features = wanted.flatMap(({ index, mark }): Array<Feature> => {
			const place = placesByIndex.get(index);
			const properties = { mark, change: place ? changeOf(place) : "" };
			return place ? [{ type: "Feature", geometry: place.geometry, properties }] : [];
		});
		if (isStyled) {
			map?.getSource(MARKED)?.setData(collect(features));
		}
	};

	const drawRows = (): void => {
		if (!isStyled || !latest) {
			return;
		}
		isCompared = latest.places.some(({ change }) => change !== undefined);
		const features = latest.places.map((place): Feature => ({
			type: "Feature",
			geometry: place.geometry,
			properties: { index: place.index, change: changeOf(place) },
		}));
		map?.getSource(ROWS)?.setData(collect(features));
		drawMarks();
	};

	const rowsAt = ({ point: { x, y } }: MapMouseEvent): Array<number> => {
		if (!map || !isStyled) {
			return [];
		}
		const found = map.queryRenderedFeatures(
			[
				[x - REACH, y - REACH],
				[x + REACH, y + REACH],
			],
			{ layers: ROW_LAYERS },
		);
		return [...new Set(found.map(({ properties }) => Number(properties.index)))];
	};

	const closePopup = (): void => {
		popup?.remove();
		popup = undefined;
	};

	const start = (bounds?: Bounds): void => {
		if (!library || map) {
			return;
		}
		try {
			map = new library.MapView({
				container,
				style: STYLE,
				...(bounds ? { bounds, fitBoundsOptions: FIT } : null),
				attributionControl: { compact: container.clientWidth < 500 },
				cooperativeGestures: isEmbedded,
				dragRotate: false,
				pitchWithRotate: false,
				touchPitch: false,
			});
		} catch {
			say("This browser can't show the map, as it needs WebGL.");
			return;
		}
		map.addControl(new library.NavigationControl({ showCompass: false }), "top-right");
		map.on("style.load", () => {
			if (map) {
				addLayers(map);
				isStyled = true;
				say("");
				drawRows();
			}
		});
		map.on("error", () => {
			// Once it has a style, an error is only a missing tile, which leaves a gap.
			if (!isStyled) {
				say("The map couldn't be loaded. The table still works.");
			}
		});
		map.on("mousemove", (event) => {
			if (map) {
				map.getCanvas().style.cursor = rowsAt(event).length > 0 ? "pointer" : "";
			}
		});
		map.on("click", (event) => {
			together = rowsAt(event);
			const [first] = together;
			if (first !== undefined) {
				pick(first);
			}
		});
	};

	const showLatest = (shouldFit: boolean): void => {
		if (!library || !latest) {
			return;
		}
		const bounds = boundsOf(latest.places);
		if (!map) {
			start(bounds);
		} else if (shouldFit && bounds) {
			map.fitBounds(bounds, FIT);
		}
		drawRows();
	};

	import("../map/library.ts")
		.then((loaded) => {
			if (!isClosed) {
				({ library } = loaded);
				showLatest(true);
			}
		})
		.catch(() => {
			say("The map couldn't be loaded. The table still works.");
		});

	return {
		element,
		show: (reply, shouldFit) => {
			latest = reply;
			placesByIndex = new Map(reply.places.map((place) => [place.index, place]));
			closePopup();
			pointed = undefined;
			button.textContent = describeColumns(reply.columns);
			const notes = [
				...(reply.isCut ? [`First ${formatNumber(reply.places.length)} locations`] : []),
				...(reply.missing > 0
					? [`${formatCount(reply.missing, "row has", "rows have")} no location`]
					: []),
			];
			missing.textContent = notes.join(". ");
			info.hidden = false;
			showLatest(shouldFit);
		},
		select: (index) => {
			if (index === selected) {
				return;
			}
			selected = index;
			closePopup();
			drawMarks();
			const place = placesByIndex.get(index);
			const centre = place && centreOf(place);
			if (map && centre && !map.getBounds().contains(centre)) {
				map.easeTo({ center: centre });
			}
		},
		point: (index) => {
			if (index !== pointed) {
				pointed = index;
				drawMarks();
			}
		},
		describe: (index, row) => {
			const place = placesByIndex.get(index);
			const centre = place && centreOf(place);
			if (!map || !library || !centre) {
				return;
			}
			closePopup();
			const title = titleOf(columns, row);
			const room = container.clientHeight < SHORT_MAP ? 1 : MAX_FACTS;
			const facts = factsOf(columns, row, title, latest?.columns).slice(0, room);
			const position = together.indexOf(index);
			const whole = h("button", { type: "button", class: "link-button" }, "See the whole row");
			whole.addEventListener("click", () => {
				open(index);
			});
			const next = h("button", { type: "button", class: "link-button" }, "Next");
			next.addEventListener("click", () => {
				pick(together[(position + 1) % together.length] ?? index);
			});
			const content = h(
				"div",
				{ class: "map-card" },
				h("strong", {}, title ?? `Row ${formatNumber(index + 1)}`),
				h(
					"dl",
					{},
					...facts.flatMap(([name, value]) => [h("dt", {}, name), h("dd", {}, linked(value))]),
				),
				h(
					"p",
					{},
					whole,
					...(position !== -1 && together.length > 1
						? [
								h(
									"span",
									{},
									`${formatNumber(position + 1)} of ${formatNumber(together.length)} here `,
									next,
								),
							]
						: []),
				),
			);
			popup = new library.Popup({ offset: 12, maxWidth: "280px", focusAfterOpen: false })
				.setLngLat(centre)
				.setDOMContent(content)
				.addTo(map);
		},
		close: () => {
			isClosed = true;
			map?.remove();
			map = undefined;
			element.remove();
		},
	};
}
