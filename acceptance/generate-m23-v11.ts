// Preserve the genuine v10 source and use the exact reviewed producer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { radialDimensionFromSource } from '../src/dimensions.ts';

const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
for (const [file, expected] of Object.entries({
  'src/cad.ts': 'ef092ecf8213127469af0478df09db2ea549fca289f0a975e69f9bda3a129dce',
  'src/dimensions.ts': 'b01ee13dacb55428d6750a6eed6417bb25b235064ad7030bec5677af88444cbc',
  'src/radial-source.ts': '5e03d971e4b173eb58ffbd392a3decf77a89457fab2dd28d86ed84edf50b68bd',
  'acceptance/fixtures/m22-produced-v10.cadstudio': '16568d32be195e4c6aa046c489f6f01e5cf25537f7754196b93f2f9ac0b89755',
})) assert.equal(hash(readFileSync(file)), expected, `refusing different producer or input: ${file}`);

const h = new History(parseDocument(readFileSync('acceptance/fixtures/m22-produced-v10.cadstudio', 'utf8')));
const arc = radialDimensionFromSource('radius', { kind: 'arc', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, signedSweepAngle: 90 }, { x: 0, y: -20 }, 1);
const bulge = radialDimensionFromSource('diameter', { kind: 'polyline-arc', start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, bulge: -.5 }, { x: 5, y: 12 }, 1, { enabled: true, gap: 1 });
h.execute([
  { type: 'add', entity: { ...arc, id: 'fixture-arc-radius', layerId: '0' } },
  { type: 'add', entity: { ...bulge, id: 'fixture-bulge-diameter', layerId: '0' } },
]);
const text = serializeDocument(h.document);
const drawing = JSON.parse(text);
assert.equal(drawing.version, 11);
assert.equal(drawing.dwgImport.sourceName, 'sample_2000.dwg');
assert.deepEqual(new Set(drawing.entities.filter((entity: any) => entity.kind === 'dimension' && entity.source).map((entity: any) => entity.source.kind)), new Set(['circle', 'arc', 'polyline-arc']));
assert.equal(hash(text), 'bf075e8720412ae0688378ce18b9217f225d910455c20955e2acb8fdf7bc8ba9');
console.log('fixture SHA-256', hash(text));
writeFileSync('acceptance/fixtures/m23-produced-v11.cadstudio', text);
