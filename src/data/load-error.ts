import type { LoadErrorCode } from "./protocol.ts";

export class LoadError extends Error {
	readonly code: LoadErrorCode;

	constructor(code: LoadErrorCode, detail = "") {
		super(detail);
		this.name = "LoadError";
		this.code = code;
	}
}

export function codeFor(status: number, hasToken: boolean): LoadErrorCode {
	if (status === 401 && hasToken) {
		return "bad_token";
	}
	return status === 404 ? "not_found" : "refused";
}
