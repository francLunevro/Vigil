# Third-Party Notices

Vigil relies on open-source packages declared in [`package.json`](package.json) and pinned in [`package-lock.json`](package-lock.json). All direct production and development dependencies use permissive licenses; no GPL or AGPL packages are present in the dependency tree.

## Direct production dependencies

| Package | Pinned version | License |
|---|---:|---|
| `@discordjs/voice` | 0.19.2 | Apache-2.0 |
| `better-sqlite3` | 12.11.1 | MIT |
| `discord.js` | 14.27.0 | Apache-2.0 |
| `dotenv` | 16.6.1 | BSD-2-Clause |
| `express` | 5.3.0 | MIT |
| `multer` | 2.5.0 | MIT |
| `sharp` | 0.35.5 | Apache-2.0 |

## Direct development and build dependencies

| Package | Pinned version | License |
|---|---:|---|
| `@vitejs/plugin-react` | 6.1.1 | MIT |
| `acorn` | 8.18.0 | MIT |
| `eslint` | 10.17.0 | MIT |
| `globals` | 17.12.0 | MIT |
| `jsdom` | 26.1.0 | MIT |
| `react` | 19.3.0 | MIT |
| `react-dom` | 19.3.0 | MIT |
| `vite` | 8.4.4 | MIT |

## Notable transitive licenses

- **`@img/sharp-libvips-*` (`1.3.4`, `LGPL-3.0-or-later`)**: Prebuilt native `libvips` binaries dynamically loaded by `sharp` at runtime. Source code and build scripts are published upstream by the `sharp` / `libvips` maintainers. When distributing container images or binaries that include these libraries, retain upstream LGPL-3.0 notices and allow library replacement as required by the LGPL.
- **`lightningcss` (`1.33.0`, `MPL-2.0`)**: Build-time CSS tooling used only by Vite during `npm run build:web` (excluded from production runtime images built with `npm ci --omit=dev`).
- **`busboy` (`1.6.0`, MIT)** and **`streamsearch` (`1.1.0`, MIT)**: Transitive multipart upload dependencies of `multer`, copyright Brian White (MIT license included in each package's `LICENSE` file).

Full license texts and copyright notices for every installed package are retained inside `node_modules/<package>/LICENSE*` after running `npm ci`.
