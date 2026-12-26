# hyparquet 1.35.3

An unchanged copy of `src` in the [hyparquet](https://www.npmjs.com/package/hyparquet/v/1.35.3)
package, without `node.js`, so Parquet files can be read without a CDN. `LICENSE.txt` is its licence
(MIT).

It needs help to decompress some files, which comes from two more packages, copied in the same way:

- `../hyparquet-compressors`: `src` in
  [hyparquet-compressors](https://www.npmjs.com/package/hyparquet-compressors/v/1.1.5) 1.1.5 (MIT),
  without `index.js` and `compressors.js`. Those load WebAssembly, which the site's security policy
  doesn't allow. hyparquet has its own reader for the format it was for.
- `../fzstd`: `esm/index.mjs` in [fzstd](https://www.npmjs.com/package/fzstd/v/0.1.1) 0.1.1 (MIT)

The files that end in `.d.ts` and `.d.mts` are ours. They describe only the parts that
`src/data/parquet.ts` and `src/data/parquet-values.ts` use.

To update them, run this for each package in an empty folder, then copy the same files over:

```sh
npm pack hyparquet@<version>
tar xzf hyparquet-*.tgz
```
