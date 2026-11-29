import { compareStations, nearestStation, numericEdgeParameter, pathEndpoint, slicePolyline, type Path, type Station } from "./path-slice.ts";
import type { ProjectableEdge as Edge } from "./curve-projection.ts";
import { normalizeAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineSegments } from "./polyline.ts";

const curvePrecision = Math.sqrt(Number.EPSILON);
const lengthBetween = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function pathFrom(shape: Shape): Path {
  switch (shape.kind) {
    case "line": return { edges: [shape], closed: false };
    case "polyline": return { edges: polylineSegments(shape), closed: shape.closed };
    case "arc": return { edges: [{ kind: "round", arc: shape }], closed: false };
    case "circle": return { edges: [{ kind: "round", arc: { ...shape, kind: "arc", startAngle: 0, sweepAngle: 360 } }], closed: true };
    default: throw new Error("Break requires a line, arc, circle or polyline.");
  }
}

export function projectBreakPoint(shape: Shape, point: Point): Point {
  return nearestStation(pathFrom(shape), point, "Break").point;
}

function slice(path: Path, shape: Shape, from: Station, to: Station): Shape {
  if (shape.kind === "polyline") return slicePolyline(shape, path.edges, from, to, "Break");
  if (shape.kind === "line") return { kind: "line", start: from.point, end: to.point };
  if (shape.kind !== "arc" && shape.kind !== "circle") throw new Error("Unsupported Break path.");
  const original = (path.edges[0] as Extract<Edge,{kind:"round"}>).arc;
  const startAngle = normalizeAngle(original.startAngle + original.sweepAngle * numericEdgeParameter(from.parameter));
  const sweepAngle = ((to.index - from.index) + (numericEdgeParameter(to.parameter) - numericEdgeParameter(from.parameter))) * original.sweepAngle;
  const arc: Arc = { kind: "arc", center: original.center, radius: original.radius, startAngle, sweepAngle };
  const tolerance = Math.min(2, sweepAngle * Math.PI / 180) * original.radius * curvePrecision;
  if (!(sweepAngle > 0 && sweepAngle < 360) || samePoint(arcPointAt(arc, 0), arcPointAt(arc, 1)) ||
      lengthBetween(arcPointAt(arc, 0), from.point) > tolerance || lengthBetween(arcPointAt(arc, 1), to.point) > tolerance) {
    throw new Error("Break cannot retain the sliced arc at this precision. Try more widely spaced cuts.");
  }
  return arc;
}

export function breakGeometry(shape: Shape, first: Point, second?: Point) {
  const path = pathFrom(shape);
  if (path.closed && !second) throw new Error("Break at Point requires an open line, arc or polyline.");
  const a = nearestStation(path, first, "Break");
  const b = second ? nearestStation(path, second, "Break") : a;
  const projectedPoints = second ? [a.point, b.point] : [a.point];
  const comparison = compareStations(a, b);
  if (comparison && samePoint(a.point, b.point)) {
    throw new Error("The projected break points cannot be distinguished at this precision. Choose more widely spaced cuts.");
  }

  if (path.closed) {
    if (!comparison) throw new Error("Choose two different projected points to break a closed path.");
    const end = comparison > 0 ? a : { ...a, index: a.index + path.edges.length };
    return { pieces: [slice(path, shape, b, end)], projectedPoints, changed: true };
  }

  const from = comparison > 0 ? b : a;
  const to = comparison > 0 ? a : b;
  const start = pathEndpoint(path, false);
  const end = pathEndpoint(path, true);
  if (comparison === 0 && (compareStations(from, start) === 0 || compareStations(from, end) === 0)) {
    return { pieces: [shape], projectedPoints, changed: false };
  }
  const pieces: Shape[] = [];
  if (compareStations(start, from) < 0) pieces.push(slice(path, shape, start, from));
  if (compareStations(to, end) < 0) pieces.push(slice(path, shape, to, end));
  return { pieces, projectedPoints, changed: true };
}
