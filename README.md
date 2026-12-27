# Flat Data

See any data file as a table: [flatdata.app](https://flatdata.app)

Put `flatdata.app/` in front of the address of a CSV, TSV, JSON, JSON Lines, GeoJSON, TopoJSON, YAML, Parquet, Excel,
OpenDocument (`.ods`), KML or GPX file. It can be gzipped, such as `data.csv.gz`, or inside a zip file:

- `flatdata.app/example.com/data.csv`
- `flatdata.app/github.com/givefood/data/foodbanks.csv`
- `flatdata.app/gitlab.com/group/project/-/blob/main/data.json`

You can search every column at once, sort, filter and pin columns, see a summary of each one, put
rows on a map, and download the rows you end up with. The link keeps what you did. It replaces flatgithub.com, so its old links work here once you
change the domain.

On GitHub, GitLab, Codeberg, Bitbucket and Hugging Face you can also:

- browse what a person or organisation has published, such as `flatdata.app/github.com/givefood`
- pick any branch, tag, file or earlier version
- compare with the previous version, how things were a week, month or year ago, or any other version, and step through the rows that were added, removed or changed
- see what each version changed in the list of versions
- follow one row, or one value in it, back through earlier versions

Gists have all of that except branches. Public Google Sheets open with their tabs, but Google doesn't
give out earlier versions. On GitHub and GitLab, an access token opens private repositories.

## How it works

Everything runs in the visitor's browser. Files go straight from their own site to the browser, and
Cloudflare only serves the page itself. There is no server code, database, proxy or API key. The
only libraries are [MapLibre](https://github.com/maplibre/maplibre-gl-js), which draws the maps, and
[hyparquet](https://github.com/hyparam/hyparquet), which reads Parquet files. They are copied into
`vendor` rather than loaded from a CDN, and only downloaded when someone opens a map or a Parquet file.

That means a file only opens if its site lets other sites read it (with an
`Access-Control-Allow-Origin` header). Every source below and many open data sites do.

### Files from the visitor's computer

Someone can choose a file on the home page, or drop one on any page. It is handed to the background
thread as it is, and never uploaded. See `src/sources/local.ts`.

- Its address is `/your_file/` and some random characters, without its name. The page only remembers
  which file that was until it is reloaded, then asks for it again.
- Sorting, filters and searches go after a `#`, as browsers never send that part of an address to
  Cloudflare. fivebar is only told that a file was opened.
- Embeds and versions are left out, as nobody else can open the file.

### Sources

Any address works. Some platforms add more, and each one is a file in `src/sources`:

| Source                        | Lists files | Versions and changes | Private files |
| ----------------------------- | ----------- | -------------------- | ------------- |
| GitHub                        | Yes         | Yes                  | With a token  |
| GitHub Gist                   | Yes         | Yes, of whole gists  | No            |
| GitLab, on any server         | Yes         | Yes                  | With a token  |
| Codeberg, Forgejo and Gitea   | Yes         | Yes                  | No            |
| Bitbucket                     | Yes         | Yes                  | No            |
| Hugging Face datasets         | Yes         | Yes                  | No            |
| Google Sheets that are public | Its tabs    | No                   | No            |
| Any other site                | No          | No                   | No            |

Some have limits of their own:

- **Forgejo and Gitea** servers other than codeberg.org and gitea.com are recognised by the
  `/src/branch/` in their addresses.
- **Bitbucket** answers 60 requests an hour for each visitor, and opening a file counts as one. So what
  each version changed is only worked out when someone asks.
- **Hugging Face** can't list the versions of one file. They are found by asking which commit last
  changed it, then looking further back from there.
- **Google Sheets** have to be shared with anyone who has the link. The tab names come from the sheet's
  plain web page, as there is no list of them to ask for.

To add one, write a function that returns a `Place` (see `src/sources/source.ts`) and add it to the
list in `src/sources/index.ts`, and describe it in `docs/opening-files.html`. The pages show whatever the source offers.

GitHub answers 60 list requests an hour for each visitor, and gists share that limit. Lists are only loaded when someone opens
one, and opening a file by its address doesn't use any. A token raises the limit to 5,000.

### Access tokens

A token stays in the visitor's browser: until they close the tab, or for longer if they ask. It is
only sent to the site it is for. While one is saved, the fivebar visitor counter isn't loaded, so no
other site's code runs beside the token or hears the names of private files. Cloudflare still sees
the address of each page it serves, as it does for any site.

### Searching

`?q=` finds the rows that hold every word, in any column. Words in quotes are kept together. Some
sites have a `q` of their own, so an address that doesn't end in a data file's name keeps it: in
`flatdata.app/example.com/search?q=bread` it goes to example.com.

### Maps

`src/data/places.ts` works out where rows are: from pairs of column names such as `lat` and `lng`, a
column with two numbers in it, well-known text, or GeoJSON. It checks that at least half of the filled
rows make sense before the page offers a map. `?map=` opens it, and can name the columns to use.

The background map is the Bright style from maptiles.opencommons.uk. That site sees which tiles are
asked for, but never the rows. Up to 200,000 rows are drawn.

### Pictures

A row's panel shows a picture under any address that ends like one. `?pictures=` names columns to show as
small pictures in the table, whatever their addresses look like. Only the rows on screen are loaded, straight
from the pictures' own sites, which aren't told what page asked. Those that fail go back to being links.

### Gzipped files

Files are unzipped in the browser by its own `DecompressionStream`, going by their first bytes rather than
their names (see `src/data/gunzip.ts`). The 100 MB limit is for the unzipped file. Files made of several
gzipped parts joined together work too.

### Zip files

`src/data/zip.ts` reads the list at the end of a zip file, then unzips only the file that is opened. When there are
several, the page lists them, and `?zipFile=` says which one is open.

- `dataFilesIn` in `src/data/format.ts` picks which to list. Text files are only listed when there is nothing else,
  as they are usually notes, but timetables (GTFS) and GeoNames use them for data.
- The page keeps the last zip file for 5 minutes, so that switching to another file in it doesn't download it again.
- Zip files are left out of the lists of files in repositories, as most hold something other than data.
- The 100 MB limit is for the zip file, and for the file opened from it once unzipped.

### CSV files

`src/data/delimited.ts` splits the text up, and `src/data/delimited-table.ts` decides which row is the headings. That
is the first one, unless it is a comment (`#`) or has fewer than half as many filled cells as most rows. Then the headings
are looked for below it in the same way as in a spreadsheet, and have to pass two more tests: few of them come up
again further down, and in tables of one or two columns one of them is a word over numbers. If none do, the first row
is used after all. `?wholeSheet=true` shows every row.

### Spreadsheets

Excel's `.xlsx` and OpenDocument's `.ods` files are both zip files of XML. `src/data/excel.ts` and
`src/data/open-document.ts` read the cells, and `src/data/spreadsheet.ts` opens the first real table, whichever
kind it is. There is no library.

- The headings are taken to be the first row about as full as most rows, and nearly all words. What is above
  that, or alone in the last rows, becomes notes. The limits for this are at the top of `src/data/headings.ts`.
- Headings that take two rows are joined, such as `2024: Q1`. A value merged down over several rows is
  repeated in each, so that sorting and filtering work.
- A sheet with no such row is shown as it is, and `?wholeSheet=true` shows any sheet that way.
- Sheets named like a cover, contents or notes, and short ones of one or two columns with no table, come after the rest.
- Dates and times are shown in the same way as in other files, whatever format the sheet uses. Numbers are shown without
  theirs, so 5% is 0.05.
- The 100 MB limit is for the XML once unzipped.

### KML and GPX files

`src/data/xml.ts` goes through the XML, as background threads have no parser for it, and hands each place to
`src/data/kml.ts` or `src/data/gpx.ts` as it ends. Shapes go in the same two columns as those in GeoJSON.

- Many KML files, such as those from ArcGIS, only have their data in an HTML table in each description. Rows of two
  cells become columns, if most descriptions have the same names in them. Other HTML becomes plain text.
- `folder` leaves out the folders that everything is in.
- Shapes made of several kinds keep the kind that says most: areas, then lines, then points.
- A KMZ file is a KML file in a zip file. The first one that isn't in a folder is opened.
- GPX files open on the first kind of thing they have more than one of. So a file with a single track, as most
  activities are, opens on the points along it.

### Parquet files

Parquet files can be far bigger than a CSV, but they list their parts at the end. So the page asks for
the end first, then only for the parts it needs, using range requests. Sites that can't send part of a
file have all of it downloaded, up to 100 MB.

- A file is read in full if that takes up to 100 MB of downloads, 300 MB of memory once decompressed and
  10 million values. Otherwise only its first rows are read, up to about a quarter to a half of that,
  and the page says how many there are in all. These limits are at the top of `src/data/parquet.ts`.
- Part of a file can't be compared with another version, as rows would seem to be added or removed.
- Columns of pictures, sound and other binary data are left out, and named above the table.
- Whole numbers and decimals too long to hold exactly are kept as text. Structs become columns such as
  `address.town`, and lists and maps are shown as JSON.

### Links

Add `#L19` to go to row 19, or `#L19-open` to open the whole row, which is also what the address becomes when
someone opens one. Embeds only mark the row. Rows are numbered in the order shown, so sorting or filtering takes it off
the address.

### Back and Forward

Each change to the table adds to the browser's history, so Back undoes it without loading the file again.
Typing in a box counts as one change until there is a pause (see `src/ui/steps.ts`). An open row is one
step too, however many rows are looked at before it is closed. These steps aren't
counted as visits. Embeds never add to the history, as Back would then undo things in the embed instead of
leaving the page around it.

### Embeds

`/embed/` in front of an address gives a plainer page, for an iframe on another site. Embed, in the
Share menu above a table, writes the HTML (see `src/embed.ts`). In `public/_headers`, only these addresses may be
framed, so nobody can put the rest of the site inside their own page. Embeds ignore access tokens and
don't load fivebar.

`columns` and `show` only mean something here. In any other address they go to the file's own site.

### Badge

[![Open in Flat Data](https://flatdata.app/badge.svg)](https://flatdata.app/github.com/givefood/data/foodbanks.csv)

`public/badge.svg` is for people to put in their own READMEs. Its words are drawn as shapes, so it looks
the same whatever fonts someone has. `src/badge.ts` writes the Markdown and HTML for it:

```md
[![Open in Flat Data](https://flatdata.app/badge.svg)](https://flatdata.app/github.com/givefood/data/foodbanks.csv)
```

### Docs

[flatdata.app/docs](https://flatdata.app/docs) explains the sources, features and parameters to people. Its
pages are plain HTML in `docs.html` and `docs`, and `docs/layout.ts` adds the lists of pages and headings
when the site is built. A test checks its parameters and links.
[`public/llms.txt`](public/llms.txt) describes every address and parameter, for AI assistants and anyone else
writing links. A test checks it against the code.

### Comparing versions

Rows are matched by the column, or pair of columns, that is different in every row and still matches
the most rows between the two versions. When there isn't one, whole rows are compared, so an edited
row shows as one removed and one added. Anyone can choose a different column on the page.

### Following a row

A row is followed by the same column, or pair of columns, that tells rows apart when comparing. Files
can have thousands of versions, so the page checks them at wider and wider gaps, then narrows down
where each change happened. A change that was undone between two checks is missed. It stops after 3 new
pages of the version list, 60 versions or 5 changes until someone asks for more, and skips versions
that can't be read.

What each version changed is worked out as the list is scrolled. Files over 2 MB wait to be asked,
because every version has to be downloaded.

### The code

- `home.html`: the home page, as plain HTML. Every other address gets `index.html` (see `public/_redirects`)
- `public/favicons`: copies of the icons of the sites in the home page's examples, so that showing them asks
  those sites for nothing
- `scripts/list-commits.js`: writes `commits.csv`, the home page's example of this repository's own commits. GitHub
  runs it on each push to `main` and keeps the file on the `data` branch, so updating it doesn't deploy the site
- `docs.html` and `docs`: the docs pages. `src/docs.ts` marks the section being read
- `src/sources`: turns addresses into places to read from
- `src/data`: downloads, parses, compares, sorts and filters in a background thread
- `src/data/parquet.ts`: reads Parquet files with `vendor/hyparquet`, whose README says how to update it
- `src/map`: loads MapLibre from `vendor/maplibre-gl`, whose README says how to update it
- `src/ui`: the pages, the table and the pickers
- `src/view.ts`: keeps sorting, filters and the rest in the link

## Working on it

You need Node.js 22.19 or later.

```sh
npm install
npm run dev
npm run check
npm test
npm run test:browser
```

`npm run check` looks at formatting, lint rules and types. `npm run format` fixes formatting.

`npm run test:browser` builds the site and uses it in Chromium, Firefox and WebKit, with made-up
answers in place of the sites that data comes from. Get the browsers first with
`npx playwright install --with-deps`. Add `-- --project=chromium` to use only one. Deploys don't run
these tests, but pull requests do.

They also run [axe](https://github.com/dequelabs/axe-core)'s accessibility checks on each kind of page
and on what opens over it. Anything new that opens should call `expectNoFaults` too. Those checks find
only some problems, so try new features with the keyboard and a screen reader as well.

## Deploying

`npm run deploy` builds the site and puts it on Cloudflare. Sign in first with `npx cf auth login`.

Pushes to `main` deploy by themselves. Cloudflare is connected to the repository and runs
[a build](https://developers.cloudflare.com/workers/ci-cd/builds/) with these commands, so a failed
check or test stops the deploy:

- Build: `npm run check && npm test && npm run build`
- Deploy: `npx cf deploy --prebuilt`

Other branches aren't built there. GitHub runs the same checks on pull requests, and the
browser tests.

The build's API token needs Workers Edit and Account Settings Read on the account, Workers Routes Edit on
`flatdata.app`, and User Details Read and Memberships Read.

## Licence

[MIT](LICENSE)
