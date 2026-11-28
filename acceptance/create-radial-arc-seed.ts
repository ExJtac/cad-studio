import { writeFileSync } from 'node:fs';
import { History, serializeDocument } from '../src/cad.ts';

const h = new History();
h.execute([
  { type: 'add', entity: { kind: 'polyline', id: 'lens', layerId: '0', closed: true, vertices: [
    { point: { x: 0, y: 0 }, bulge: .5 },
    { point: { x: 10, y: 0 }, bulge: .5 },
  ] } },
  { type: 'add', entity: { kind: 'arc', id: 'arc', layerId: '0', center: { x: 30, y: 0 }, radius: 5, startAngle: 0, sweepAngle: 90 } },
  { type: 'add', entity: { kind: 'circle', id: 'circle', layerId: '0', center: { x: 50, y: 0 }, radius: 5 } },
]);
writeFileSync('verification/m23-browser-seed.cadstudio', serializeDocument(h.document));
