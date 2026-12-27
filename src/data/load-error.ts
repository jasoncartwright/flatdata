import type { LoadErrorCode, ZipContents } from "./protocol.ts";

export class LoadError extends Error {
	readonly code: LoadErrorCode;

	constructor(code: LoadErrorCode, detail = "") {
		super(detail);
		this.name = "LoadError";
		this.code = code;
	}
}

/** A zip file holds several files, and none of them has been chosen. */
export class ChoiceError extends LoadError {
	readonly zip: ZipContents;

	constructor(zip: ZipContents) {
		super("several_files");
		this.name = "ChoiceError";
		this.zip = zip;
	}
}

export function codeFor(status: number, hasToken: boolean): LoadErrorCode {
	if (status === 401 && hasToken) {
		return "bad_token";
	}
	return status === 404 ? "not_found" : "refused";
}
