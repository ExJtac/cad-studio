import { writeFileSync } from 'node:fs';
import { bounds, History } from '../src/cad.ts';
import { arcLengthDimensionFromSource, dimensionLayout } from '../src/dimensions.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';

const source = { kind: 'arc' as const, center: { x: 0, y: 0 }, radius: 10, startAngle: 45, signedSweepAngle: 90 };
const build = (symbol: 'before' | 'above' | 'none') => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...arcLengthDimensionFromSource(source, { x: 0, y: 20 }, 3, { start: 0, end: 1 }, symbol), id: 'd', layerId: '0' } });
  return h;
};
const references = Object.fromEntries((['before', 'above'] as const).map(symbol => {
  const shape = build(symbol).document.entities[0];
  if (shape.kind !== 'dimension') throw new Error('Expected dimension');
  const cap = dimensionLayout(shape).label.paths[0].bbox;
  return [symbol, { x: (cap.minX + cap.maxX) / 2, y: cap.maxY - .12 }];
}));
for (const symbol of ['before', 'above', 'none'] as const) {
  const h = build(symbol), box = bounds(h.document.entities)!;
  const pixel = (point: { x: number; y: number }) => ({ x: (point.x - box.minX + 10) * 10, y: (box.maxY - point.y + 10) * 10 });
  writeFileSync(`verification/m27-cap-${symbol}.svg`, plotSvg(h.document, 1));
  writeFileSync(`verification/m27-cap-${symbol}.pdf`, await plotPdf(h.document, 1));
  writeFileSync(`verification/m27-cap-${symbol}.json`, JSON.stringify({ before: pixel(references.before), above: pixel(references.above) }));
}
