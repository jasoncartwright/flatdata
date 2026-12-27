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
			// With a window, it only redraws one that is covered every two seconds, which looks like a
			// page that hangs. One at a time, none are.
			workers: process.env.CI ? 1 : undefined,
			use: {
				...devices["Desktop Firefox"],
				// Maps need WebGL. Without a graphics card, Firefox only has it when told to, and with a
				// window. The checks on GitHub give it a pretend screen to open one on.
				headless: !process.env.CI,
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
