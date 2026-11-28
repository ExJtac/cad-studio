# Independent acceptance checks

These focused checks do not establish feature parity or cross-platform support. Run from the repository root with Node 22 and installed root dependencies. Keep raw output in `verification/`.

```sh
npm ci --prefix acceptance
python3 -m venv acceptance/.venv
acceptance/.venv/bin/pip install -r acceptance/requirements.txt
node --experimental-strip-types --test acceptance/core.test.ts acceptance/dxf.test.ts acceptance/plot.test.ts > verification/core-dxf-plot.log 2>&1
acceptance/.venv/bin/python acceptance/external_dxf.py > verification/external-dxf.log 2>&1
node --experimental-strip-types acceptance/render-pdf.ts
pdftoppm -f 1 -singlefile -r 254 -gray verification/scale-1.pdf verification/scale-1
pdftoppm -f 1 -singlefile -r 254 -gray verification/scale-2.pdf verification/scale-2
python3 acceptance/measure_pdf.py > verification/pdf-render-test.log 2>&1
```

`dxf.test.ts` generates the ignored `verification/export-control.dxf` consumed by `external_dxf.py`. Poppler `pdftoppm` is required for the independent PDF measurement. The browser runner requires a running local application, for example `npm run dev`, and an installed Chrome on macOS; on other hosts Playwright's installed Chromium is the default. Set `CAD_BASE_URL` and `CAD_CHROME_PATH` to override the server or browser executable. The desktop runner defaults to the packaged macOS arm64 executable; set `CAD_DESKTOP_PATH` to override it.

```sh
node acceptance/browser.mjs > verification/browser-test.log 2>&1
node acceptance/desktop.mjs > verification/desktop-test.log 2>&1
```

The browser suite mocks the File System Access picker and writes. The desktop suite stubs only the OS save dialog while exercising Electron IPC and the real filesystem. Test-generated files are disposable and ignored.
