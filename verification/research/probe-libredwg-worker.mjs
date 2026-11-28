// Isolated DWG candidate evaluation, not application import coverage.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { launchBrowser } from '../../acceptance/browser-launch.mjs';

if (!process.argv[2] || !process.argv[3]) throw new Error('Pass extracted package and pinned fixture directories.');
const packageRoot = resolve(process.argv[2]), fixtureRoot = resolve(process.argv[3]);
const manifest = JSON.parse(await readFile(new URL('./libredwg-fixtures.json', import.meta.url), 'utf8'));
const fixtures = manifest.fixtures.filter(row => row.filename.endsWith('.dwg'));
for (const fixture of fixtures) {
  assert.equal(createHash('sha256').update(await readFile(resolve(fixtureRoot, fixture.filename))).digest('hex'), fixture.sha256);
}
const server = createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
    if (path === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>Isolated DWG worker probe</title>'); return; }
    const fixture = path.startsWith('/fixtures/');
    const root = fixture ? fixtureRoot : packageRoot;
    const file = resolve(root, '.' + (fixture ? path.slice('/fixtures'.length) : path));
    if (!file.startsWith(root + sep)) { response.writeHead(404).end(); return; }
    const body = await readFile(file);
    response.setHeader('Content-Type', extname(file) === '.wasm' ? 'application/wasm' : fixture ? 'application/octet-stream' : 'text/javascript');
    response.end(body);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await launchBrowser();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const runs = await page.evaluate(async filenames => {
    const source = `import { LibreDwg } from ${JSON.stringify(location.origin + '/lib/index.js')};
      try {
        const lib = await LibreDwg.create(${JSON.stringify(location.origin + '/wasm')});
        const facts = [];
        for (const filename of ${JSON.stringify(filenames)}) {
          const response = await fetch(${JSON.stringify(location.origin + '/fixtures/')} + filename);
          if (!response.ok) throw new Error('Missing fixture');
          let pointer;
          try {
            lib.FS.writeFile(filename, new Uint8Array(await response.arrayBuffer()));
            const raw = lib.dwg_read_file(filename); pointer = raw.data;
            if (raw.error !== 0 || !pointer) throw new Error('Raw reader failure '+raw.error);
            const { database, stats } = lib.convertEx(pointer);
            facts.push({ filename, error:raw.error, stats, entities:database.entities });
          } finally {
            if (pointer) lib.dwg_free(pointer);
            if (lib.FS.analyzePath(filename,false).exists) lib.FS.unlink(filename);
          }
        }
        let malformed;
        let pointer;
        try {
          lib.FS.writeFile('truncated.dwg', new TextEncoder().encode('AC1021'));
          const raw = lib.dwg_read_file('truncated.dwg'); pointer=raw.data;
          malformed={error:raw.error, hasPointer:Boolean(pointer)};
        } finally {
          if(pointer) lib.dwg_free(pointer);
          if(lib.FS.analyzePath('truncated.dwg',false).exists) lib.FS.unlink('truncated.dwg');
        }
        self.postMessage({ok:true,facts,malformed});
      } catch(error) { self.postMessage({ok:false,error:String(error),stack:error?.stack}); }
    `;
    const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
    try {
      const results = [];
      for (let i = 0; i < 2; i++) {
        const worker = new Worker(url, {type:'module'});
        try {
          results.push(await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('DWG worker exceeded45second probe deadline')),45000);
            worker.onmessage = event => { clearTimeout(timer); resolve(event.data); };
            worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message)); };
          }));
        } finally { worker.terminate(); }
      }
      return results;
    } finally { URL.revokeObjectURL(url); }
  }, fixtures.map(row => row.filename));
  console.log(JSON.stringify({engine:process.env.CAD_BROWSER || 'chromium', version:browser.version(), runs},null,2));
  const nodeFacts = JSON.parse(await readFile(resolve(fixtureRoot,'wrapper-facts.json'),'utf8'));
  for (const run of runs) {
    assert.equal(run.ok, true, JSON.stringify(run));
    assert.notEqual(run.malformed.error, 0, 'truncated header must not report success');
    for (const fact of run.facts) {
      const expected = nodeFacts.find(row => row.name + '.dwg' === fact.filename);
      // Node baseline is retained as JSON, which omits undefined optional fields.
      // Compare the same serialization boundary, not structured-clone key presence.
      assert.deepEqual(JSON.parse(JSON.stringify(fact.entities)), expected.entities);
      assert.deepEqual(fact.stats, expected.stats);
    }
  }
  console.log('PASS two fresh module workers decode four pinned fixtures with JSON-visible facts identical to Node and report truncated-header failure; raw pointers freed, workers terminated.');
  console.log('LIMIT no application integration, independent browser CAD consumer, mid-operation cancellation, trap recovery or sustained memory evidence.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
