import { writeFileSync } from 'node:fs';
import { History, serializeDocument } from '../src/cad.ts';

const p = (x: number, y: number) => ({ x, y });
const h = new History();
h.execute({ type: 'put-layer', layer: { id: 'source', name: 'Source', color: '#ff0000', visible: true, locked: false } });
h.execute({ type: 'put-layer', layer: { id: 'current', name: 'Current', color: '#0000ff', visible: true, locked: false } });
h.execute({ type: 'add', entity: {
  kind: 'dimension', mode: 'linear', id: 'base', layerId: 'source',
  start: p(0, 0), end: p(3, 4), placement: p(0, 8), angle: 0,
  textHeight: 1, fontId: 'noto-sans-regular-5.3.0',
} });
writeFileSync('verification/m29-browser-seed.cadstudio', serializeDocument(h.document));
