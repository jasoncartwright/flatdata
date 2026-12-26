# MapLibre GL JS 6.23.1

An unchanged copy of the files Flat Data uses from `dist` in the
[maplibre-gl](https://www.npmjs.com/package/maplibre-gl/v/6.23.1) package, so the map doesn't need a
CDN. `LICENSE.txt` is its licence (BSD 3-Clause).

`maplibre-gl.d.mts` is ours. It describes only the parts that `src/map/library.ts` and
`src/ui/map.ts` use, as the package's own types need several others to be installed.

To update it, run this in an empty folder, then copy the same files over from `package/dist`:

```sh
npm pack maplibre-gl@<version>
tar xzf maplibre-gl-*.tgz
```
