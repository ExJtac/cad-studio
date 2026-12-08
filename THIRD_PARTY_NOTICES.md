# Third-party components

CAD Studio uses the following direct dependencies. The package lock pins their versions and their transitive npm dependencies.

| Component | Version | License | Use |
| --- | --- | --- | --- |
| [Bezier.js](https://github.com/Pomax/bezierjs) | 6.1.4 | MIT | Bézier evaluation and extrema for outline selection |
| [FontKit](https://github.com/foliojs/fontkit) | 3.0.0 | MIT | Shapes and outlines text in the model |
| [Noto Sans Regular](https://github.com/notofonts/latin-greek-cyrillic) packaged by [Fontsource](https://fontsource.org/fonts/noto-sans) | 5.3.0 | OFL-1.1 | Embedded Latin, Greek and Cyrillic font subsets |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | 1.17.1 | MIT | Client-side vector PDF output |
| [occt-wasm](https://github.com/andymai/occt-wasm) | 5.18.6 | MIT OR Apache-2.0 wrapper; LGPL-2.1 with Open CASCADE exception kernel | Solid modeling kernel for the Revolve preview |
| [Electron](https://github.com/electron/electron) | 45.5.0 | MIT | Desktop runtime |
| [Electron Packager](https://github.com/electron/packager) | 20.3.1 | BSD-2-Clause | Desktop packaging |
| [TypeScript](https://github.com/microsoft/TypeScript) | 7.0.2 | Apache-2.0 | Type checking |
| [Vite](https://github.com/vitejs/vite) | 8.4.0 | MIT | Browser development and build |

The packaged Electron runtime includes its own license and Chromium third-party notices. The browser build and the desktop renderer include the bundled JavaScript dependencies and their licenses in `BUNDLE_LICENSES.md`.

## DWG decoder and linked runtime

CAD Studio uses the JavaScript wrapper from [@mlightcad/libredwg-web 0.9.5](https://github.com/mlightcad/libredwg-web/tree/43488eeb89d1d367d7e89a8e81aeb0a898aa7c2c) and a patched build of that LibreDWG source under GPL-3.0-or-later. The CAD Studio patch exposes the source thickness scalar and the build sets explicit WebAssembly memory sizes.

The distribution includes decoder notices in `dwg-decoder/licenses/` and corresponding source archives, patch and build instructions in `dwg-decoder/source/`. The notices cover LibreDWG, the jsmn source submodule, Emscripten, musl, mimalloc and the applicable LLVM runtimes. The pinned runtime manifest records the final linker inputs and decoder hashes.

## Open CASCADE Technology kernel

The Revolve preview makes use of [Open CASCADE Technology](https://github.com/Open-Cascade-SAS/OCCT), compiled to WebAssembly and published as [occt-wasm 5.18.6](https://registry.npmjs.org/occt-wasm/5.18.6). CAD Studio loads the unmodified `occt-wasm.wasm` binary from that package and checks its SHA-256, `a6f73558d9e7b860a344f1e9129e0473bcfc63f4c9ab9cf355d30522c3919519`, before use. The package was built from [occt-wasm commit b0897c0](https://github.com/andymai/occt-wasm/tree/b0897c0420c0786ffee89af2e94e4554ce87fef5) with the kernel source at [OCCT commit a9620f6](https://github.com/andymai/OCCT/tree/a9620f61e167ebaef90a15d61d25ebe00a6a8720), which declares version 8.0.2. CAD Studio has not rebuilt the binary from that source.

Open CASCADE Technology is licensed under the GNU Lesser General Public License version 2.1 with the Open CASCADE exception version 1.0. Both texts are in `licenses/occt/` in the source tree and in built distributions. The occt-wasm wrapper and build tooling are licensed under MIT OR Apache-2.0. Built distributions do not yet bundle the kernel's corresponding source or a reproducible build recipe, so builds that contain the kernel are development builds and have not been reviewed for release.

## occt-wasm MIT license

The worker bundle includes the occt-wasm TypeScript wrapper and loader, used here under the MIT option.

Copyright (c) 2026 Andy Mai

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Bezier.js MIT license

Copyright (c) Pomax

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## b-spline MIT license

The static de Boor recurrence in `src/spline.ts` is adapted from [b-spline 2.0.2](https://github.com/thibauts/b-spline/tree/bf9bcfb9b982b96b6ee9749e8ac6be3416fb2a03). CAD Studio owns knot validation, span selection, scaled homogeneous arithmetic and projection.

The MIT License (MIT)

Copyright (c) 2015 Thibaut Séguy <thibaut.seguy@gmail.com>

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## ezdxf MIT license

The local Boehm knot insertion update in `src/spline.ts` is adapted from [ezdxf 1.4.3](https://github.com/mozman/ezdxf/blob/df5ef277fcc674d77580143212ec63dd981cc2b3/src/ezdxf/math/bspline.py). CAD Studio supplies its own domain and multiplicity rules, scaled homogeneous arithmetic, cyclic basis handling and result verification.

Source file copyright (c) 2012-2025, Manfred Moitzi.

MIT License

Copyright (c) 2020 Manfred Moitzi

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
