/** Reads JSON whose shape is set by whoever wrote it, which nothing here can check. */
export function parseJson<Shape>(text: string): Shape {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion
	return JSON.parse(text) as Shape;
}
