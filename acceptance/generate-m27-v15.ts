// Preserve the genuine v14 input and require the reviewed arc-length producer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { arcLengthDimensionFromSource } from '../src/dimensions.ts';

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
for (const [file, expected] of Object.entries({
  'src/cad.ts': '78d5a2576d9273a4d032f136e3af1df36770c560409c37ed6924c8906195c071',
  'src/dimensions.ts': '2cfd239a140abd4cf34f9fbee6209f2b81f128366f000cba6b03270b9292f434',
  'src/arc-cap-label.ts': 'a0fed43205442bba97ea6064d801f7c09ff2094634129eee6c992616098a05bb',
  'acceptance/fixtures/m26-produced-v14.cadstudio': 'cc9ca10748e90e3a6f610b7432225421911096b261168a2aac4a957bff5ba314',
})) assert.equal(hash(readFileSync(file)), expected, `refusing different producer or input: ${file}`);

const h = new History(parseDocument(readFileSync('acceptance/fixtures/m26-produced-v14.cadstudio', 'utf8')));
const arc = arcLengthDimensionFromSource({ kind: 'arc', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, signedSweepAngle: 90 }, { x: 20, y: 0 }, 2, { start: .25, end: .75 }, 'above');
const bulge = arcLengthDimensionFromSource({ kind: 'polyline-arc', start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, bulge: -.5 }, { x: 5, y: 12 }, 1, { start: .2, end: .8 }, 'none');
h.execute([
  { type: 'add', entity: { ...arc, id: 'fixture-length-arc', layerId: '0' } },
  { type: 'add', entity: { ...bulge, id: 'fixture-length-bulge', layerId: '0' } },
]);
const text = serializeDocument(h.document);
const drawing = JSON.parse(text);
assert.equal(drawing.version, 15);
assert.equal(drawing.dwgImport.sourceName, 'sample_2000.dwg');
assert.deepEqual(new Set(drawing.entities.filter((entity: any) => entity.kind === 'dimension' && entity.mode === 'arc-length').map((entity: any) => entity.source.kind)), new Set(['arc', 'polyline-arc']));
assert.equal(hash(text), '4da1173aea09caf2e655d76a3b640a3cf3f7562ca1d953c41c262f77f31ca34f');
console.log('fixture SHA-256', hash(text));
writeFileSync('acceptance/fixtures/m27-produced-v15.cadstudio', text);
