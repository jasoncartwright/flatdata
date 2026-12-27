import { describe, expect, it } from "vitest";
import { createSteps } from "../src/ui/steps.ts";

const name = { box: "name", isEmptied: false };
const town = { box: "town", isEmptied: false };

describe("steps for the Back button", () => {
	it("are one for each click", () => {
		const steps = createSteps();
		expect(steps.isNew(undefined, 0)).toBe(true);
		expect(steps.isNew(undefined, 1)).toBe(true);
	});

	it("are one for a word, however long it takes to type", () => {
		const steps = createSteps();
		expect(steps.isNew(name, 0)).toBe(true);
		expect(steps.isNew(name, 900)).toBe(false);
		expect(steps.isNew(name, 1800)).toBe(false);
	});

	it("start again after a pause, in another box or after a click", () => {
		const steps = createSteps();
		steps.isNew(name, 0);
		expect(steps.isNew(name, 1001)).toBe(true);
		expect(steps.isNew(town, 1100)).toBe(true);
		expect(steps.isNew(undefined, 1200)).toBe(true);
		expect(steps.isNew(town, 1300)).toBe(true);
	});

	it("start again after going back", () => {
		const steps = createSteps();
		steps.isNew(name, 0);
		steps.end();
		expect(steps.isNew(name, 100)).toBe(true);
	});

	it("keep what was typed before a box was emptied", () => {
		const steps = createSteps();
		steps.isNew(name, 0);
		expect(steps.isNew({ box: "name", isEmptied: true }, 300)).toBe(true);
		expect(steps.isNew(name, 600)).toBe(false);
	});
});
