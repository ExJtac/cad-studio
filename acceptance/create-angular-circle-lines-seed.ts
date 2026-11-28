import { writeFileSync } from 'node:fs';
import { History, serializeDocument } from '../src/cad.ts';

const h = new History();
h.execute([
  { type: 'add', entity: { kind: 'circle', id: 'circle', layerId: '0', center: { x: 0, y: 0 }, radius: 10 } },
  { type: 'add', entity: { kind: 'line', id: 'horizontal', layerId: '0', start: { x: 30, y: 0 }, end: { x: 50, y: 0 } } },
  { type: 'add', entity: { kind: 'line', id: 'vertical', layerId: '0', start: { x: 40, y: -10 }, end: { x: 40, y: 10 } } },
  { type: 'add', entity: { kind: 'line', id: 'parallel', layerId: '0', start: { x: 30, y: 5 }, end: { x: 50, y: 5 } } },
  { type: 'add', entity: { kind: 'polyline', id: 'vertical-poly', layerId: '0', closed: false, vertices: [
    { point: { x: 75, y: -10 }, bulge: 0 },
    { point: { x: 75, y: 10 }, bulge: 0 },
  ] } },
  { type: 'add', entity: { kind: 'polyline', id: 'mixed', layerId: '0', closed: false, vertices: [
    { point: { x: 60, y: 0 }, bulge: .5 },
    { point: { x: 70, y: 0 }, bulge: 0 },
    { point: { x: 80, y: 0 }, bulge: 0 },
  ] } },
]);
writeFileSync('verification/m25-browser-seed.cadstudio', serializeDocument(h.document));
