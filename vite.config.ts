import workersLint from "@cloudflare/oxlint-config/vite-plus";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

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
		cloudflare(),
	],
	build: { rolldownOptions: { input: ["index.html", "home.html", "docs.html"] } },
	fmt: { useTabs: true },
	lint: {
		extends: [workersLint],
		env: workersLint.env,
		ignorePatterns: workersLint.ignorePatterns,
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
