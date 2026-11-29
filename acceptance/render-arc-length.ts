import { writeFileSync } from 'node:fs';
import { History } from '../src/cad.ts';
import { angularDimensionFromSource, arcLengthDimensionFromSource } from '../src/dimensions.ts';
import { plotSvg, plotPdf } from '../src/plot.ts';

for (const mid of [45, 135, 225, 315]) {
  for (const displayRadius of [.5, 5, 20]) {
    for (const symbol of ['before', 'above', 'none'] as const) {
      const radians = mid * Math.PI / 180;
      const source = { kind: 'arc' as const, center: { x: 0, y: 0 }, radius: 10, startAngle: (mid + 315) % 360, signedSweepAngle: 90 };
      const placement = { x: displayRadius * Math.cos(radians), y: displayRadius * Math.sin(radians) };
      const h = new History();
      const dimension = arcLengthDimensionFromSource(source, placement, 2, { start: 0, end: 1 }, symbol);
      h.execute({ type: 'add', entity: { ...dimension, id: 'd', layerId: '0' } });
      writeFileSync(`verification/m27-${mid}-${displayRadius}-${symbol}.svg`, plotSvg(h.document, 1));
      if (mid === 225 && displayRadius === 20 && symbol === 'above') writeFileSync('verification/m27-southwest.pdf', await plotPdf(h.document, 1));
    }
  }
  const toPoint = (angle: number, radius: number) => ({ x: radius * Math.cos(angle * Math.PI / 180), y: radius * Math.sin(angle * Math.PI / 180) });
  const h = new History();
  const dimension = angularDimensionFromSource({ kind: 'points', vertex: { x: 0, y: 0 }, first: toPoint(mid - 45, 10), second: toPoint(mid + 45, 10) }, toPoint(mid, 20), 2);
  h.execute({ type: 'add', entity: { ...dimension, id: 'd', layerId: '0' } });
  writeFileSync(`verification/m27-angular-${mid}.svg`, plotSvg(h.document, 1));
}
