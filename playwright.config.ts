import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;
const address = `http://localhost:${String(PORT)}`;

/** Tests of the built site in real browsers. The rest, in test/*.test.ts, run without one. */
export default defineConfig({
	testDir: "test/browser",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	// A test that only passes on its second go is reported as flaky, and should be fixed.
	retries: process.env.CI ? 1 : 0,
	workers: process.env.CI ? 4 : undefined,
	reporter: process.env.CI ? [["github"], ["list"]] : "list",
	use: {
		baseURL: address,
		// Dates and numbers are written the reader's own way, so everyone tests with the same one.
		locale: "en-GB",
		timezoneId: "Europe/London",
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				// Lets a made-up site's page hold an embed, which here comes from this computer.
				launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] },
			},
		},
		{
			name: "firefox",
			use: {
				...devices["Desktop Firefox"],
				// Maps need WebGL, which Firefox leaves off where there is no graphics card.
				launchOptions: { firefoxUserPrefs: { "webgl.force-enabled": true } },
			},
		},
		{ name: "webkit", use: devices["Desktop Safari"] },
	],
	webServer: {
		// Unlike the development server, this has the headers and redirects that the live site does.
		command: `npm run build && npx vp preview --port ${String(PORT)} --strictPort`,
		url: address,
		reuseExistingServer: false,
	},
});
