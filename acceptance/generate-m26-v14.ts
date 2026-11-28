// Preserve the genuine v13 input and require the reviewed ordinate producer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { ordinateDimensionFromLocal } from '../src/dimensions.ts';

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
for (const [file, expected] of Object.entries({
  'src/cad.ts': 'fc4eb183c252cdec455ef539fa4ab8bd39d287aa3e104a3443ca0771d993a2aa',
  'src/dimensions.ts': '4dadf2e1e77c6ee460e8d7354acc62e331870c3196e156dcb56fb5ecb38d6d91',
  'src/analytic.ts': '44c45eb837a4c358013c76c9494fc7dbd23c0ac490019f2510e8f1aaeb5818e9',
  'acceptance/fixtures/m25-produced-v13.cadstudio': '3f59fced1d9edd25ee2e4b59a2f95a3e0fc3700e546896db498fcee0bdbc0734',
})) assert.equal(hash(readFileSync(file)), expected, `refusing different producer or input: ${file}`);

const h = new History(parseDocument(readFileSync('acceptance/fixtures/m25-produced-v13.cadstudio', 'utf8')));
const datum = { origin: { x: 10, y: 20 }, rotation: 17, handedness: 1 as const };
for (const [id, x] of [['fixture-ordinate-zero', 0], ['fixture-ordinate-negative', -3], ['fixture-ordinate-positive', 4]] as const) {
  const dimension = ordinateDimensionFromLocal('x', datum, { x, y: 4 }, { x: 6, y: 9 }, 1);
  h.execute({ type: 'add', entity: { ...dimension, id, layerId: '0' } });
}
const text = serializeDocument(h.document);
const drawing = JSON.parse(text);
assert.equal(drawing.version, 14);
assert.equal(drawing.dwgImport.sourceName, 'sample_2000.dwg');
assert.deepEqual(drawing.entities.filter((e: any) => e.kind === 'dimension' && e.mode === 'ordinate').map((e: any) => e.localFeature.x), [0, -3, 4]);
assert.equal(hash(text), 'cc9ca10748e90e3a6f610b7432225421911096b261168a2aac4a957bff5ba314');
console.log('fixture SHA-256', hash(text));
writeFileSync('acceptance/fixtures/m26-produced-v14.cadstudio', text);
