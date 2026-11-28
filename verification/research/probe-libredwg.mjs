// Isolated candidate evaluation; no CAD Studio import support is implied.
// Args: extracted @mlightcad/libredwg-web package, pinned fixture directory.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const packageDir = resolve(process.argv[2]);
const fixtures = resolve(process.argv[3]);
const { LibreDwg } = await import(pathToFileURL(join(packageDir, 'lib/index.js')).href);
const lib = await LibreDwg.create(join(packageDir, 'wasm'));
const manifest = JSON.parse(readFileSync(new URL('./libredwg-fixtures.json', import.meta.url), 'utf8'));
const pins = Object.fromEntries(manifest.fixtures.filter(f => f.filename.endsWith('.dwg'))
  .map(f => [f.filename.slice(0, -4), f.sha256]));
const facts = [];
for (const [name, digest] of Object.entries(pins)) {
  const bytes = readFileSync(join(fixtures, name + '.dwg'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  // Use the raw result because the convenience reader only warns about most errors.
  const filename = 'cad-studio-probe-' + name + '.dwg';
  let pointer;
  try {
    lib.FS.writeFile(filename, bytes);
    const result = lib.dwg_read_file(filename);
    pointer = result.data;
    assert.equal(result.error, 0, 'raw read error must remain observable');
    assert.ok(pointer);
    const { database, stats } = lib.convertEx(pointer);
    assert.equal(database.entities.length, 1);
    assert.equal(stats.unknownEntityCount, 0);
    const row = { name, rawReadError: result.error, version: lib.dwg_get_version_type(pointer), stats, entities: database.entities };
    facts.push(row);
    console.log(JSON.stringify(row));
  } finally {
    if (pointer) lib.dwg_free(pointer);
    if (lib.FS.analyzePath(filename, false).exists) lib.FS.unlink(filename);
  }
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const dxf = lib.dwg_write_dxf(buffer);
  assert.ok(dxf, 'DWG to DXF conversion');
  writeFileSync(join(fixtures, name + '-converted.dxf'), dxf);
  assert.equal(lib.FS.analyzePath('tmp.dwg', false).exists, false);
  assert.equal(lib.FS.analyzePath('tmp.dxf', false).exists, false);
}
writeFileSync(join(fixtures, 'wrapper-facts.json'), JSON.stringify(facts, null, 2) + '\n');
console.log('PASS four pinned R2007 raw readers and DXF exports; allocated read pointers freed and temporary virtual files removed.');
console.log('LIMIT: unknownEntityCount is not a completeness certificate; unsupported known types can return undefined without incrementing it.');
console.log('LIMIT: raw Polyline extrusion vector is recorded without normalization; compare independently against paired DXF.');
