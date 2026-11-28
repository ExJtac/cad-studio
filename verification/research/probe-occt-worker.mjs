import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { launchBrowser } from '../../acceptance/browser-launch.mjs';
const root = process.argv[2] && resolve(process.argv[2]);
if (!root) throw new Error('Pass the extracted occt-wasm package directory. No dependencies are installed.');
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    if (path === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>CAD Studio isolated kernel probe</title>'); return; }
    const file = resolve(root, '.' + path);
    if (!file.startsWith(root + sep)) { response.writeHead(404).end(); return; }
    const body = await readFile(file);
    response.setHeader('Content-Type', extname(file) === '.wasm' ? 'application/wasm' : 'text/javascript');
    response.end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const result = await page.evaluate(async () => {
    const source = `import { OcctKernel } from ${JSON.stringify(location.origin + '/dist/index.js')};
      let kernel;
      try {
        kernel = await OcctKernel.init();
        const initialCount = kernel.shapeCount;
        const box = kernel.makeBox(10,20,30), moved = kernel.translate(box,5,0,0);
        const union = kernel.fuse(box,moved), common = kernel.common(box,moved), cut = kernel.cut(box,moved);
        const volumes = [box,moved,union,common,cut].map(s => kernel.getVolume(s));
        const valid = [box,moved,union,common,cut].map(s => kernel.isValid(s));
        let invalidRejected = false;
        try { kernel.makeBox(0,1,1); } catch { invalidRejected = true; }
        const inputVolumeAfterError = kernel.getVolume(box);
        kernel.releaseAll();
        const finalCount = kernel.shapeCount;
        self.postMessage({ok:true,initialCount,volumes,valid,invalidRejected,inputVolumeAfterError,finalCount});
      } catch(error) { self.postMessage({ok:false,error:String(error),stack:error?.stack}); }
      finally { kernel?.[Symbol.dispose](); }
    `;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      const results = [];
      for (let run = 0; run < 2; run++) {
        const worker = new Worker(url, { type: 'module' });
        try {
          results.push(await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Kernel worker exceeded45second probe deadline')), 45000);
            worker.onmessage = event => { clearTimeout(timeout); resolve(event.data); };
            worker.onerror = event => { clearTimeout(timeout); reject(new Error(event.message)); };
          }));
        } finally { worker.terminate(); }
      }
      return results;
    } finally { URL.revokeObjectURL(url); }
  });
  for (const run of result) {
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.equal(run.initialCount, 0); assert.equal(run.finalCount, 0);
    assert.equal(run.invalidRejected, true); assert.equal(run.inputVolumeAfterError, 6000);
    assert.ok(run.valid.every(Boolean));
    [6000,6000,9000,3000,3000].forEach((expected,i) => assert.ok(Math.abs(run.volumes[i]-expected) <= expected*1e-9));
  }
  console.log(JSON.stringify({engine:process.env.CAD_BROWSER||'chromium',version:browser.version(),runs:result},null,2));
  console.log('PASS module-worker loading, analytic Boolean volumes, input preservation, explicit release and fresh-instance isolation; mid-operation cancellation/trap recovery unverified');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
