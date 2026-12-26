import type { Raw } from "./index.js";

export function wkbToGeojson(reader: { view: DataView; offset: number }): Raw;
