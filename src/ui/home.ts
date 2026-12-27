import { findInput } from "../sources/index.ts";
import { chooseFile } from "./own-file.ts";

/** Makes the address box work on the home page, whose content is in home.html. */
export function startHome(
	home: HTMLElement,
	go: (address: string) => void,
	openFile: (file: File) => void,
): void {
	home.querySelector(".open-file button")?.addEventListener("click", () => {
		chooseFile(openFile);
	});
	const form = home.querySelector("form");
	const input = home.querySelector("input");
	const error = home.querySelector(".address-error");
	form?.addEventListener("submit", (event) => {
		event.preventDefault();
		const found = findInput(input?.value ?? "");
		if (typeof found === "object") {
			go(found.address);
			return;
		}
		if (error) {
			error.textContent =
				found === "incomplete"
					? "Add the repository's name too, such as github.com/owner/repository."
					: "Paste the address of a data file, a repository or a public Google Sheet.";
		}
		input?.focus();
	});
}
