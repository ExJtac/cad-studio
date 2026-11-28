import { writeFileSync } from 'node:fs';
import { bounds, History } from '../src/cad.ts';
import { angularDimensionFromSource } from '../src/dimensions.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';

const sources = {
  circle: { kind: 'circle-angle' as const, center: { x: 0, y: 0 }, radius: 10, firstAngle: 0, second: { x: 0, y: 25 } },
  lines: { kind: 'line-pair' as const, first: { start: { x: -10, y: 0 }, end: { x: 10, y: 0 } }, second: { start: { x: 0, y: -10 }, end: { x: 0, y: 10 } } },
};
for (const [name, source] of Object.entries(sources)) {
  const h = new History();
  const dimension = angularDimensionFromSource(source, { x: 10, y: 10 }, 1);
  h.execute({ type: 'add', entity: { ...dimension, id: 'angular', layerId: '0' } });
  const box = bounds(h.document.entities)!;
  const pixel = (x: number, y: number) => ({ x: (x - box.minX + 10) * 10, y: (box.maxY - y + 10) * 10 });
  writeFileSync(`verification/m25-${name}.svg`, plotSvg(h.document, 1));
  writeFileSync(`verification/m25-${name}.pdf`, await plotPdf(h.document, 1));
  writeFileSync(`verification/m25-${name}-samples.json`, JSON.stringify({ arc: pixel(10, 10), chordOnly: pixel(Math.sqrt(50), Math.sqrt(50)) }));
}
