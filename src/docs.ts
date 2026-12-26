/** Marks the section being read in the list of headings on a docs page. The pages are in docs. */
import { countVisits } from "./analytics.ts";
import { movedTo } from "./docs-moved.ts";
import "./style.css";
import "./docs.css";

/** How far down the window a heading counts as reached, in pixels. */
const READING_LINE = 96;

const nav = document.querySelector<HTMLElement>(".docs-contents");
const sections = [...document.querySelectorAll<HTMLAnchorElement>(".docs-contents a")].flatMap(
	(link) => {
		const heading = document.querySelector<HTMLElement>(link.hash);
		return heading ? [{ link, heading }] : [];
	},
);

let current: HTMLAnchorElement | undefined;
/** The section someone asked for, and where the page was once it got there. */
let chosen: { link: HTMLAnchorElement; top: number } | undefined;
let frame = 0;

/**
 * The last headings can't reach the top of the window, so over the last windowful of the page the
 * line moves down to meet them.
 */
function readingLine(): number {
	const { scrollHeight, clientHeight } = document.documentElement;
	const furthest = scrollHeight - clientHeight;
	const last = Math.min(furthest, clientHeight);
	const progress = last > 0 ? Math.max(0, 1 - (furthest - scrollY) / last) : 0;
	return READING_LINE + progress * (clientHeight - READING_LINE);
}

function findCurrent(): HTMLAnchorElement | undefined {
	if (chosen && Math.abs(chosen.top - scrollY) < 2) {
		return chosen.link;
	}
	chosen = undefined;
	const line = readingLine();
	return sections.findLast(({ heading }) => heading.getBoundingClientRect().top <= line)?.link;
}

function update(): void {
	frame = 0;
	const next = findCurrent();
	if (next === current) {
		return;
	}
	current?.removeAttribute("aria-current");
	next?.setAttribute("aria-current", "true");
	current = next;
	if (nav && nav.scrollHeight > nav.clientHeight) {
		// Only the list is scrolled. scrollIntoView could move the page as well.
		const top = next ? next.getBoundingClientRect().top - nav.getBoundingClientRect().top : 0;
		nav.scrollTop = next ? nav.scrollTop + top - nav.clientHeight / 2 : 0;
	}
}

function schedule(): void {
	frame ||= requestAnimationFrame(update);
}

/** Marks the section in the address, even if it is too near the end to be scrolled to the top. */
function choose(): void {
	const link = sections.find(({ link: { hash } }) => hash === location.hash)?.link;
	chosen = link && { link, top: scrollY };
	schedule();
}

nav?.addEventListener("click", () => {
	// The browser goes to the section after this event.
	setTimeout(choose);
});
addEventListener("hashchange", choose);
addEventListener("scroll", schedule, { passive: true });
addEventListener("resize", schedule);
const moved = movedTo(location.pathname, location.hash);
if (moved === undefined) {
	countVisits();
	choose();
} else {
	location.replace(moved);
}
