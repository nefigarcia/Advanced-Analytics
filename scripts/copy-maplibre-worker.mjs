/**
 * MapLibre GL 6 loads its web worker from a sibling file resolved against
 * `import.meta.url`. Once Next.js bundles the library that sibling no longer
 * exists, so the worker is served from /public instead (see setWorkerUrl in
 * components/network-map.tsx). Runs on `npm install` so the copy always
 * matches the installed MapLibre version.
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve("maplibre-gl/package.json"));
const { version } = require("maplibre-gl/package.json");
const outDir = join(process.cwd(), "public", "maplibre");
mkdirSync(outDir, { recursive: true });
copyFileSync(join(pkgDir, "dist", "maplibre-gl-worker.mjs"), join(outDir, "maplibre-gl-worker.mjs"));
console.log(`maplibre-gl ${version} worker → public/maplibre/maplibre-gl-worker.mjs`);
