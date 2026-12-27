import { readTables } from "../src/data/tables.ts";
import type { Table } from "../src/data/tables.ts";
import { findPlace } from "../src/sources/index.ts";
import type { Owner, Place } from "../src/sources/source.ts";

export function table(csv: string): Table {
	const [first] = readTables(csv, "csv");
	if (first === undefined) {
		throw new TypeError("There is no table in that CSV");
	}
	return first;
}

function find(address: string): Place | Owner {
	const url = new URL(address, "https://flatdata.app");
	const found = findPlace(url.pathname, url.search);
	if (typeof found === "string") {
		throw new TypeError(`${address} is ${found}`);
	}
	return found;
}

/** The file or repository at an address on this site. */
export function place(address: string): Place {
	const found = find(address);
	if (!("fileRequests" in found)) {
		throw new TypeError(`${address} is an owner`);
	}
	return found;
}

/** The person or organisation at an address on this site. */
export function owner(address: string): Owner {
	const found = find(address);
	if (!("listRepositories" in found)) {
		throw new TypeError(`${address} is a file or repository`);
	}
	return found;
}
