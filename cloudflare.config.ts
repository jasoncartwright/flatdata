import { defineConfig } from "cf/config";

/** Static files only. Everything else happens in the visitor's browser. */
export default defineConfig({
	worker: {
		name: "flatdata",
		compatibilityDate: "2026-12-17",
		domains: ["flatdata.app"],
		assets: { notFoundHandling: "single-page-application" },
	},
});
