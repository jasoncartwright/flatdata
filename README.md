# Flat Data

See any data file as a table: [flatdata.app](https://flatdata.app)

Put `flatdata.app/` in front of the address of a CSV, TSV, JSON or GeoJSON file:

- `flatdata.app/example.com/data.csv`
- `flatdata.app/github.com/givefood/data/foodbanks.csv`
- `flatdata.app/gitlab.com/group/project/-/blob/main/data.json`

You can sort, filter and pin columns, and the link keeps what you did. It replaces flatgithub.com, so
its old links work here once you change the domain.

## How it works

Everything runs in the visitor's browser. Files go straight from their own site to the browser, and
Cloudflare only serves the page itself. There is no server code, database, proxy or API key. The
page has no libraries in it either.

That means a file only opens if its site lets other sites read it (with an
`Access-Control-Allow-Origin` header). GitHub, GitLab and many open data sites do.

### Sources

Any address works. Some platforms add more, and each one is a file in `src/sources`:

| Source | Opens files | Lists a repository's files | Earlier versions |
| ------ | ----------- | -------------------------- | ---------------- |
| GitHub | Yes         | Yes                        | Yes              |
| GitLab | Yes         | Yes                        | Yes              |
| Others | Yes         | No                         | No               |

To add one, write a function that returns a `Place` (see `src/sources/source.ts`) and add it to the
list in `src/sources/index.ts`. The pages show whatever the source offers.

GitHub answers 60 list requests an hour for each visitor. Lists are only loaded when someone opens
one, and opening a file by its address doesn't use any.

### The code

- `src/sources`: turns addresses into places to read from
- `src/data`: downloads, parses, sorts and filters in a background thread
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

Pushes to `main` deploy by themselves once the repository has an
[Actions secret](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
called `CLOUDFLARE_API_TOKEN`. The token needs to edit Workers Scripts on one account and Workers
Routes on the flatdata.app zone.
