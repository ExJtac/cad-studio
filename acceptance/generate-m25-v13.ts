// Preserve the genuine v12 drawing and use the exact reviewed angular producer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { angularDimensionFromSource } from '../src/dimensions.ts';

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
for (const [file, expected] of Object.entries({
  'src/cad.ts': '9cfee2e9608e230b9c20d52421acff53ac6adf6a03097ee23d595f0d04fdfc9b',
  'src/dimensions.ts': '84b7e79f4496d9ee4d69959c9e9c0daf1dd92e827214d94a3eec08a8e1491476',
  'src/analytic.ts': '44c45eb837a4c358013c76c9494fc7dbd23c0ac490019f2510e8f1aaeb5818e9',
  'acceptance/fixtures/m24-produced-v12.cadstudio': 'f6d892f81216502536a65062bf104c092395a34562a98af14c810431236d64f3',
})) assert.equal(hash(readFileSync(file)), expected, `refusing different producer or input: ${file}`);

const h = new History(parseDocument(readFileSync('acceptance/fixtures/m24-produced-v12.cadstudio', 'utf8')));
const circle = angularDimensionFromSource({ kind: 'circle-angle', center: { x: 0, y: 0 }, radius: 10, firstAngle: 0, second: { x: 0, y: 25 } }, { x: -10, y: -10 }, 2);
const lines = angularDimensionFromSource({ kind: 'line-pair', first: { start: { x: -10, y: 0 }, end: { x: 10, y: 0 } }, second: { start: { x: 0, y: -10 }, end: { x: 0, y: 10 } } }, { x: 10, y: 10 }, 2);
h.execute([
  { type: 'add', entity: { ...circle, id: 'fixture-angular-circle', layerId: '0' } },
  { type: 'add', entity: { ...lines, id: 'fixture-angular-lines', layerId: '0' } },
]);
const text = serializeDocument(h.document);
const drawing = JSON.parse(text);
assert.equal(drawing.version, 13);
assert.equal(drawing.dwgImport.sourceName, 'sample_2000.dwg');
assert.ok(drawing.entities.some((entity: any) => entity.kind === 'dimension' && entity.mode === 'angular' && entity.source.kind === 'circle-angle'));
assert.ok(drawing.entities.some((entity: any) => entity.kind === 'dimension' && entity.mode === 'angular' && entity.source.kind === 'line-pair'));
assert.equal(hash(text), '3f59fced1d9edd25ee2e4b59a2f95a3e0fc3700e546896db498fcee0bdbc0734');
console.log('fixture SHA-256', hash(text));
writeFileSync('acceptance/fixtures/m25-produced-v13.cadstudio', text);
