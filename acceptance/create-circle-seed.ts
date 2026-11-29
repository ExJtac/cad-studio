import { writeFileSync } from 'node:fs';
import { History, serializeDocument } from '../src/cad.ts';
const h = new History();
h.execute({ type: 'add', entity: { kind: 'line', id: 'reference', layerId: '0', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } } });
writeFileSync('verification/m30-browser-seed.cadstudio', serializeDocument(h.document));
