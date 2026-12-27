import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";
import { addDocsLayout, DOCS_PAGES } from "./docs/layout.ts";
import { addShareTags } from "./docs/share-tags.ts";

export default defineConfig({
	plugins: [
		{
			// The development server doesn't read public/_redirects.
			name: "home-page",
			configureServer: ({ middlewares }) => {
				middlewares.use((request, _response, next) => {
					if (/^\/(?:\?|$)/u.test(request.url ?? "")) {
						request.url = "/home";
						request.originalUrl = "/home";
					}
					next();
				});
			},
		},
		{
			name: "docs-layout",
			transformIndexHtml: {
				order: "pre",
				handler: (html, { path }) => addDocsLayout(html, path),
			},
		},
		{
			name: "share-tags",
			transformIndexHtml: { order: "pre", handler: addShareTags },
		},
		cloudflare(),
	],
	// The code that reads Parquet files is only loaded for them, which needs modules.
	worker: { format: "es" },
	build: {
		rolldownOptions: {
			input: [
				"index.html",
				"home.html",
				"docs.html",
				...DOCS_PAGES.map(({ path }) => `${path.slice(1)}.html`),
			],
		},
	},
	fmt: { useTabs: true, ignorePatterns: ["vendor/**"] },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: [...(workersLint.ignorePatterns ?? []), "vendor/**"],
		options: { typeAware: true, typeCheck: true },
		overrides: [
			{
				// The shared rules are for Workers. These files run in a browser, where checking
				// an event's target with instanceof is the usual way.
				files: ["src/**"],
				env: { browser: true },
				rules: { "@nkzw/no-instanceof": "off" },
			},
		],
	},
});
