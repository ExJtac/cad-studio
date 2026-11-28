# Third-party components

CAD Studio uses the following direct dependencies. The package lock pins their versions and their transitive npm dependencies.

| Component | Version | License | Use |
| --- | --- | --- | --- |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | 1.17.1 | MIT | Client-side vector PDF output |
| [Electron](https://github.com/electron/electron) | 45.5.0 | MIT | Desktop runtime |
| [Electron Packager](https://github.com/electron/packager) | 20.3.1 | BSD-2-Clause | Desktop packaging |
| [TypeScript](https://github.com/microsoft/TypeScript) | 7.0.2 | Apache-2.0 | Type checking |
| [Vite](https://github.com/vitejs/vite) | 8.4.0 | MIT | Browser development and build |

The packaged Electron runtime includes its own license and Chromium third-party notices. The browser build and the desktop renderer include the bundled JavaScript dependencies and their licenses in `BUNDLE_LICENSES.md`.
