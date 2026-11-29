import { writeFileSync } from 'node:fs';
import { History, serializeDocument } from '../src/cad.ts';
const h = new History();
h.execute([
  { type: 'add', entity: { kind: 'line', id: 'horizontal', layerId: '0', start: { x: -10, y: 0 }, end: { x: 10, y: 0 } } },
  { type: 'add', entity: { kind: 'circle', id: 'source-circle', layerId: '0', center: { x: 0, y: 5 }, radius: 1 } },
  { type: 'add', entity: { kind: 'line', id: 'vertical', layerId: '0', start: { x: 0, y: -10 }, end: { x: 0, y: 10 } } },
]);
writeFileSync('verification/m31-browser-seed.cadstudio', serializeDocument(h.document));
