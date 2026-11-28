import { writeFileSync } from 'node:fs';
import { bounds, History } from '../src/cad.ts';
import { angularDimensionFromSource } from '../src/dimensions.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';

const h = new History();
const angular = angularDimensionFromSource({
  kind: 'points', vertex: { x: 0, y: 0 }, first: { x: 10, y: 0 }, second: { x: 0, y: 10 },
}, { x: 10, y: 10 }, 1);
h.execute({ type: 'add', entity: { ...angular, id: 'angular', layerId: '0' } });
const box = bounds(h.document.entities)!;
const pixel = (x: number, y: number) => ({ x: (x - box.minX + 10) * 10, y: (box.maxY - y + 10) * 10 });
writeFileSync('verification/m24-angular.svg', plotSvg(h.document, 1));
writeFileSync('verification/m24-angular.pdf', await plotPdf(h.document, 1));
writeFileSync('verification/m24-angular-samples.json', JSON.stringify({
  arc: pixel(10, 10), chordOnly: pixel(Math.sqrt(50), Math.sqrt(50)),
}));
