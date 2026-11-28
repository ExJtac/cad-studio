import { writeFileSync } from 'node:fs';
import { bounds, History } from '../src/cad.ts';
import { ordinateDimensionFromPoints } from '../src/dimensions.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';

const h = new History();
const dimension = ordinateDimensionFromPoints('x', {
  origin: { x: 0, y: 0 }, rotation: 0, handedness: 1,
}, { x: 5, y: 5 }, { x: 10, y: 5 }, 1);
h.execute({ type: 'add', entity: { ...dimension, id: 'ordinate', layerId: '0' } });
const box = bounds(h.document.entities)!;
const pixel = (x: number, y: number) => ({ x: (x - box.minX + 10) * 10, y: (box.maxY - y + 10) * 10 });
writeFileSync('verification/m26-ordinate.svg', plotSvg(h.document, 1));
writeFileSync('verification/m26-ordinate.pdf', await plotPdf(h.document, 1));
writeFileSync('verification/m26-ordinate-samples.json', JSON.stringify({
  first: pixel(5, 5.5), middle: pixel(7.5, 5), last: pixel(10, 4.5), fakeChord: pixel(6, 5),
}));
