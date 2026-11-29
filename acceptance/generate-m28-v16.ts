// Preserve the genuine v15 input and require the reviewed jogged-radius producer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { joggedRadiusDimensionFromSource } from '../src/dimensions.ts';

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
for (const [file, expected] of Object.entries({
  'src/cad.ts': '119095969e206d1c4f839b1c0f308b0c1c2af188c0bf0dc4daca421ad04547c3',
  'src/dimensions.ts': '18a9517e638753dff61949c8a4fd186de2e5e508b8519cafea500f5032b89b33',
  'src/transform.ts': '5c08e11f48d2e6716acf2e04fc0d200fc9ecfc5c171d617b48ad75ddb77925d6',
  'acceptance/fixtures/m27-produced-v15.cadstudio': '4da1173aea09caf2e655d76a3b640a3cf3f7562ca1d953c41c262f77f31ca34f',
})) assert.equal(hash(readFileSync(file)), expected, `refusing different producer or input: ${file}`);
const p = (x: number, y: number) => ({ x, y });
const h = new History(parseDocument(readFileSync('acceptance/fixtures/m27-produced-v15.cadstudio', 'utf8')));
const circle = joggedRadiusDimensionFromSource({ kind: 'circle', center: p(0, 0), radius: 10 }, p(2, 0), p(20, 0), p(6, 0), 1);
const arc = joggedRadiusDimensionFromSource({ kind: 'arc', center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90 }, p(-4, 0), p(0, -20), p(-2, -5), 1, 90);
const bulge = joggedRadiusDimensionFromSource({ kind: 'polyline-arc', start: p(0, 0), end: p(10, 0), bulge: .5 }, p(5, -6), p(5, -12), p(5, -4), 1, 90);
h.execute([
  { type: 'add', entity: { ...circle, id: 'fixture-jog-circle', layerId: '0' } },
  { type: 'add', entity: { ...arc, id: 'fixture-jog-arc', layerId: '0' } },
  { type: 'add', entity: { ...bulge, id: 'fixture-jog-bulge', layerId: '0' } },
]);
h.execute({ type: 'mirror', copies: [{ id: 'fixture-jog-circle', newId: 'fixture-jog-reflected' }], axisStart: p(0, -1), axisEnd: p(0, 1) });
const text = serializeDocument(h.document);
const drawing = JSON.parse(text);
assert.equal(drawing.version, 16);
assert.equal(drawing.dwgImport.sourceName, 'sample_2000.dwg');
assert.deepEqual(new Set(drawing.entities.filter((e: any) => e.kind === 'dimension' && e.mode === 'jogged-radius').map((e: any) => e.source.kind)), new Set(['circle', 'arc', 'polyline-arc']));
assert.equal(hash(text), '18240b46e095371001f1a971903120ab40ab8e9b8e2669d6106b439c7872bcfd');
console.log('fixture SHA-256', hash(text));
writeFileSync('acceptance/fixtures/m28-produced-v16.cadstudio', text);
