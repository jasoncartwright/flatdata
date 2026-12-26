import { findInput } from "../sources/index.ts";
import { h } from "./dom.ts";

const EXAMPLES: Array<[address: string, about: string]> = [
	["github.com/givefood/data/foodbanks.csv", "UK food banks, updated through the day"],
	[
		"github.com/givefood/data/foodbanks.csv?compare=previous",
		"What the last update to that file changed",
	],
	["ourworldindata.org/grapher/life-expectancy.csv", "Life expectancy by country since 1950"],
	["www.gov.uk/bank-holidays.json", "UK bank holidays"],
	["github.com/datasets/country-codes/data/country-codes.csv", "Country names and codes"],
	["github.com/vega/vega-datasets/data/cars.json", "Cars from 1970 to 1982"],
	["github.com/cldf-datasets/wals/cldf/languages.csv", "Languages of the world"],
];

export function renderHome(go: (address: string) => void): HTMLElement {
	const input = h("input", {
		type: "text",
		id: "address",
		name: "address",
		placeholder: "example.com/data.csv",
		autocomplete: "off",
		autocapitalize: "off",
		spellcheck: "false",
		"aria-describedby": "address-error",
	});
	const error = h("p", { id: "address-error", class: "address-error", role: "alert" });
	const form = h(
		"form",
		{ class: "address-form" },
		h("label", { for: "address" }, "flatdata.app/"),
		input,
		h("button", { type: "submit", class: "button is-primary" }, "Open"),
	);
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const found = findInput(input.value);
		if (typeof found === "object") {
			go(found.address);
			return;
		}
		error.textContent =
			found === "incomplete"
				? "Add the repository's name too, such as github.com/owner/repository."
				: "Paste the address of a data file, or of something on GitHub or GitLab.";
		input.focus();
	});

	return h(
		"main",
		{ class: "home" },
		h(
			"section",
			{ class: "hero" },
			h("p", { class: "brand" }, "Flat Data"),
			h("h1", {}, "See any data file as a table"),
			h(
				"p",
				{},
				"Paste the address of a CSV, JSON or YAML file, or put flatdata.app/ in front of it. For files on GitHub and GitLab you can also browse the repository, go back to earlier versions and see what changed.",
			),
			form,
			error,
		),
		h(
			"section",
			{ class: "examples" },
			h("h2", {}, "Try one"),
			h(
				"ul",
				{},
				...EXAMPLES.map(([address, about]) =>
					h("li", {}, h("a", { href: `/${address}` }, address), h("span", {}, about)),
				),
			),
		),
		h(
			"footer",
			{},
			h(
				"p",
				{},
				"Files go straight from their own site to your browser, not through ours. Links from flatgithub.com work here too.",
			),
		),
	);
}
