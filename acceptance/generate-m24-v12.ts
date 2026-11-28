// Preserve the genuine v11 drawing and use the exact reviewed angular producer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { angularDimensionFromSource } from '../src/dimensions.ts';

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
for (const [file, expected] of Object.entries({
  'src/cad.ts': 'c627394f9ba1f7c89771ff52022e1ff199e3017121b3e4b436a32e58d4d621ec',
  'src/dimensions.ts': '92bc351ea8e42e46f04b85deee19e4b7cfd20c1053b06d7bdb1fb60f497112fb',
  'src/radial-source.ts': '01362d95b1dd17b17c90214ce4a0b169eaf0a97d42e0d7a57f7ccf5859a36aa9',
  'acceptance/fixtures/m23-produced-v11.cadstudio': 'bf075e8720412ae0688378ce18b9217f225d910455c20955e2acb8fdf7bc8ba9',
})) assert.equal(hash(readFileSync(file)), expected, `refusing different producer or input: ${file}`);

const h = new History(parseDocument(readFileSync('acceptance/fixtures/m23-produced-v11.cadstudio', 'utf8')));
const points = angularDimensionFromSource({ kind: 'points', vertex: { x: 0, y: 0 }, first: { x: 10, y: 0 }, second: { x: 0, y: 10 } }, { x: 10, y: 10 }, 2);
const arc = angularDimensionFromSource({ kind: 'arc', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, signedSweepAngle: 90 }, { x: -10, y: -10 }, 2);
const poly = angularDimensionFromSource({ kind: 'polyline-arc', start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, bulge: -.5 }, { x: 5, y: 10 }, 1);
h.execute([
  { type: 'add', entity: { ...points, id: 'fixture-angular-points', layerId: '0' } },
  { type: 'add', entity: { ...arc, id: 'fixture-angular-arc', layerId: '0' } },
  { type: 'add', entity: { ...poly, id: 'fixture-angular-polyline', layerId: '0' } },
]);
const text = serializeDocument(h.document);
const drawing = JSON.parse(text);
assert.equal(drawing.version, 12);
assert.equal(drawing.dwgImport.sourceName, 'sample_2000.dwg');
assert.deepEqual(new Set(drawing.entities.filter((entity: any) => entity.kind === 'dimension' && entity.mode === 'angular').map((entity: any) => entity.source.kind)), new Set(['points', 'arc', 'polyline-arc']));
assert.equal(hash(text), 'f6d892f81216502536a65062bf104c092395a34562a98af14c810431236d64f3');
console.log('fixture SHA-256', hash(text));
writeFileSync('acceptance/fixtures/m24-produced-v12.cadstudio', text);
