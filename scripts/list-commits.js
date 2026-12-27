/** Prints this repository's commits as a CSV file, newest first. Merges are left out, as they change nothing themselves. */
import { execFileSync } from "node:child_process";

const REPO = "https://github.com/jasoncartwright/flatdata";

const log = execFileSync(
	"git",
	[
		"log",
		"--no-merges",
		"--shortstat",
		"--date=format-local:%Y-%m-%dT%H:%M:%SZ",
		"--format=%x00%cd%x1f%H%x1f%s%x1f",
	],
	{ encoding: "utf8", env: { ...process.env, TZ: "UTC" }, maxBuffer: 2 ** 28 },
);

const count = (stats, pattern) => pattern.exec(stats)?.[1] ?? "0";
const quote = (value) => (/[",\r\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

const rows = log
	.split("\0")
	.slice(1)
	.map((entry) => {
		const [date, hash, message, stats] = entry.split("\u001F");
		return [
			date,
			message,
			count(stats, /(\d+) files? changed/u),
			count(stats, /(\d+) insertions?/u),
			count(stats, /(\d+) deletions?/u),
			`${REPO}/commit/${hash}`,
		];
	});

const header = ["date", "message", "files_changed", "lines_added", "lines_removed", "link"];
process.stdout.write([header, ...rows].map((row) => `${row.map(quote).join(",")}\n`).join(""));
