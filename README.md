# Flat Data

See any data file as a table: [flatdata.app](https://flatdata.app)

Put `flatdata.app/` in front of the address of a CSV, TSV, JSON, GeoJSON, TopoJSON or YAML file:

- `flatdata.app/example.com/data.csv`
- `flatdata.app/github.com/givefood/data/foodbanks.csv`
- `flatdata.app/gitlab.com/group/project/-/blob/main/data.json`

You can search every column at once, sort, filter and pin columns, see a summary of each one, and
download the rows you end up with. The link keeps what you did. It replaces flatgithub.com, so its old links work here once you
change the domain.

On GitHub and GitLab you can also:

- browse a person's or organisation's repositories, such as `flatdata.app/github.com/givefood`
- pick any branch, tag, file or earlier version
- compare with the previous version, how things were a week, month or year ago, or any other version, and step through the rows that were added, removed or changed
- see what each version changed in the list of versions
- follow one row, or one value in it, back through earlier versions
- open private repositories with an access token

## How it works

Everything runs in the visitor's browser. Files go straight from their own site to the browser, and
Cloudflare only serves the page itself. There is no server code, database, proxy or API key. The
page has no libraries in it either.

That means a file only opens if its site lets other sites read it (with an
`Access-Control-Allow-Origin` header). GitHub, GitLab and many open data sites do.

### Sources

Any address works. Some platforms add more, and each one is a file in `src/sources`:

| Source | Opens files | Repositories, branches and files | Versions and changes | Private files |
| ------ | ----------- | -------------------------------- | -------------------- | ------------- |
| GitHub | Yes         | Yes                              | Yes                  | With a token  |
| GitLab | Yes         | Yes                              | Yes                  | With a token  |
| Others | Yes         | No                               | No                   | No            |

To add one, write a function that returns a `Place` (see `src/sources/source.ts`) and add it to the
list in `src/sources/index.ts`, and describe it in `docs.html`. The pages show whatever the source offers.

GitHub answers 60 list requests an hour for each visitor. Lists are only loaded when someone opens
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

### Links

Add `#L19` to go to row 19. Rows are numbered in the order shown, so sorting or filtering takes it off
the address.

[flatdata.app/docs](https://flatdata.app/docs) explains the sources, features and parameters to people. It
is plain HTML in `docs.html`, and a test checks its parameters, example links and contents list.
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
- `docs.html`: the docs page, served at `/docs`, with `src/docs.ts` marking the section being read
- `src/sources`: turns addresses into places to read from
- `src/data`: downloads, parses, compares, sorts and filters in a background thread
- `src/ui`: the pages, the table and the pickers
- `src/view.ts`: keeps sorting, filters and the rest in the link

## Working on it

You need Node.js 22.19 or later.

```sh
npm install
npm run dev
npm run check
npm test
```

`npm run check` looks at formatting, lint rules and types. `npm run format` fixes formatting.

## Deploying

`npm run deploy` builds the site and puts it on Cloudflare. Sign in first with `npx cf auth login`.

Pushes to `main` deploy by themselves. Cloudflare is connected to the repository and runs
[a build](https://developers.cloudflare.com/workers/ci-cd/builds/) with these commands, so a failed
check or test stops the deploy:

- Build: `npm run check && npm test && npm run build`
- Deploy: `npx cf deploy --prebuilt`

Other branches aren't built there. GitHub runs the same checks on pull requests.

The build's API token needs Workers Edit and Account Settings Read on the account, Workers Routes Edit on
`flatdata.app`, and User Details Read and Memberships Read.

## Licence

[MIT](LICENSE)
