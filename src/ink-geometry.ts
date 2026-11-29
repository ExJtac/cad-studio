import { Bezier } from "bezier-js";
import type { Point } from "./cad.ts";
import type { InkPath } from "./typography.ts";

export const maximumExpansionCost = 64 * 1024 * 1024;
export const vectorPathCommandCost = (argumentCount: number): number => 128 + 48 * argumentCount;

type InkEdge = Readonly<{kind:"line";start:Point;end:Point}> | Readonly<{kind:"bezier";curve:Bezier}>;

export function* glyphEdges(
  path: Pick<InkPath,"commands">, project: (point: Point) => Point = point => point,
): Iterable<InkEdge> {
  let first: Point | undefined;
  let previous: Point | undefined;
  for (const { command, args } of path.commands) {
    if (command === "moveTo") {
      first = previous = project({x:args[0],y:args[1]});
      continue;
    }
    if (!previous || !first) continue;
    if (command === "closePath") {
      if (previous.x !== first.x || previous.y !== first.y) yield { kind: "line", start: previous, end: first };
      previous = first;
      continue;
    }
    const points = [previous];
    for (let index = 0; index < args.length; index += 2) points.push(project({x:args[index],y:args[index+1]}));
    const end = points.at(-1)!;
    if (command === "lineTo") yield { kind: "line", start: previous, end };
    else yield { kind: "bezier", curve: new Bezier(points) };
    previous = end;
  }
}

export function projectedInkBounds(paths: readonly InkPath[], project: (point: Point) => Point) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const path of paths) for (const edge of glyphEdges(path,project)) {
    if (edge.kind === "line") {
      minX = Math.min(minX,edge.start.x,edge.end.x);
      maxX = Math.max(maxX,edge.start.x,edge.end.x);
      minY = Math.min(minY,edge.start.y,edge.end.y);
      maxY = Math.max(maxY,edge.start.y,edge.end.y);
    } else {
      const box = edge.curve.bbox();
      minX = Math.min(minX,box.x.min);
      maxX = Math.max(maxX,box.x.max);
      minY = Math.min(minY,box.y.min);
      maxY = Math.max(maxY,box.y.max);
    }
  }
  return {minX,maxX,minY,maxY};
}
