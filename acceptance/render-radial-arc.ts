import { writeFileSync } from 'node:fs';
import { bounds, History } from '../src/cad.ts';
import { radialDimensionFromSource } from '../src/dimensions.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';

const h = new History();
const dimension = radialDimensionFromSource('radius', {
  kind: 'arc', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, signedSweepAngle: 90,
}, { x: 0, y: -20 }, 1);
h.execute({ type: 'add', entity: { ...dimension, id: 'd', layerId: '0' } });
const b = bounds(h.document.entities)!;
const pixel = (x: number, y: number) => ({ x: (x - b.minX + 10) * 10, y: (b.maxY - y + 10) * 10 });
writeFileSync('verification/m23-extension.svg', plotSvg(h.document, 1));
writeFileSync('verification/m23-extension.pdf', await plotPdf(h.document, 1));
writeFileSync('verification/m23-extension-samples.json', JSON.stringify({
  arc: pixel(Math.SQRT1_2 * 10, -Math.SQRT1_2 * 10),
  outside: pixel(-Math.SQRT1_2 * 10, -Math.SQRT1_2 * 10),
}));
