import { alongAxis, cross, difference, dot, lineFrame, roundoff } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineArcPoint, polylineSegments, type CurvedPolylineSegment, type Polyline, type PolylineSegment, type PolylineVertex } from "./polyline.ts";

type RoundEdge = Readonly<{ kind: "round"; arc: Arc }>;
type Edge = PolylineSegment | RoundEdge;
type Path = Readonly<{ edges: readonly Edge[]; closed: boolean }>;
type Station = Readonly<{ index: number; parameter: number; point: Point }>;
type Projection = Readonly<{ station: Station; distance: number; uncertainty: number; ambiguous: boolean }>;

const curvePrecision = Math.sqrt(Number.EPSILON);
const lengthBetween = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const compareStations = (a: Station, b: Station) => a.index - b.index || a.parameter - b.parameter;

function pathFrom(shape: Shape): Path {
  switch (shape.kind) {
    case "line": return { edges: [shape], closed: false };
    case "polyline": return { edges: polylineSegments(shape), closed: shape.closed };
    case "arc": return { edges: [{ kind: "round", arc: shape }], closed: false };
    case "circle": return { edges: [{ kind: "round", arc: { ...shape, kind: "arc", startAngle: 0, sweepAngle: 360 } }], closed: true };
    default: throw new Error("Break requires a line, arc, circle or polyline.");
  }
}

function pointAt(edge: Edge, parameter: number): Point {
  if (edge.kind === "arc") return polylineArcPoint(edge, parameter);
  if (edge.kind === "round") return arcPointAt(edge.arc, parameter);
  if (parameter === 0) return edge.start;
  if (parameter === 1) return edge.end;
  const frame = lineFrame(edge);
  return alongAxis(frame.origin, frame.axis, frame.length * parameter);
}

function nearestStation(path: Path, pick: Point): Station {
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new Error("Break point coordinates must be finite.");
  const projections: Projection[] = [];
  for (const [index, edge] of path.edges.entries()) {
    const start = pointAt(edge, 0);
    const end = pointAt(edge, 1);
    const span = lengthBetween(start, end);
    const add = (parameter: number, ambiguous = false) => {
      const point = pointAt(edge, parameter);
      const distance = lengthBetween(point, pick);
      if (!Number.isFinite(distance)) return;
      if (parameter > 0 && parameter < 1 && !ambiguous) {
        if (samePoint(point, start)) parameter = 0;
        else if (samePoint(point, end)) parameter = 1;
      }
      const next = index + 1;
      const station = parameter === 1 ? { index: path.closed ? next % path.edges.length : next, parameter: 0, point }
        : { index, parameter, point };
      const scale = edge.kind === "round" ? Math.min(edge.arc.radius, span || edge.arc.radius) : span;
      projections.push({ station, distance, uncertainty: roundoff * Math.max(scale, distance), ambiguous });
    };

    if (samePoint(pick, start) || samePoint(pick, end)) {
      add(samePoint(pick, start) ? 0 : 1);
      continue;
    }
    if (edge.kind === "line") {
      const frame = lineFrame(edge);
      const projected = dot(difference(pick, frame.origin), frame.axis);
      add(projected <= 0 ? 0 : projected >= frame.length ? 1 : projected / frame.length);
      continue;
    }
    if (samePoint(pick, edge.arc.center)) {
      add(0.5, true);
      continue;
    }
    const parameter = edge.kind === "round" ? roundParameter(edge.arc, pick) : bulgedParameter(edge, pick);
    if (parameter >= 0 && parameter <= 1) add(parameter);
    else {
      add(0);
      add(1);
    }
  }

  const best = projections.reduce<Projection | undefined>((current, candidate) =>
    !current || candidate.distance < current.distance ? candidate : current, undefined);
  if (!best) throw new Error("Break cannot project this point within the available numeric range.");
  if (best.ambiguous || projections.some(candidate =>
    (candidate.ambiguous || compareStations(best.station, candidate.station) !== 0) &&
    Math.abs(candidate.distance - best.distance) <= candidate.uncertainty + best.uncertainty)) {
    throw new Error("The nearest break point is ambiguous. Pick closer to the intended segment, away from a crossing or curve center.");
  }
  return best.station;
}

function roundParameter(arc: Arc, pick: Point): number {
  const arm = difference(pick, arc.center);
  const start = angleComponents(arc.startAngle);
  const scale = Math.max(Math.abs(arm.x), Math.abs(arm.y));
  const unit = { x: arm.x / scale, y: arm.y / scale };
  const turn = Math.atan2(cross(start, unit), dot(start, unit)) * (180 / Math.PI);
  return normalizeAngle(turn) / arc.sweepAngle;
}

function bulgedParameter(edge: CurvedPolylineSegment, pick: Point): number {
  const { axis } = edge.chord;
  const arm = difference(pick, edge.midpoint);
  const scale = Math.max(Math.abs(arm.x), Math.abs(arm.y), edge.arc.radius);
  const local = { x: arm.x / scale, y: arm.y / scale };
  const normal = { x: -axis.y, y: axis.x };
  const turn = Math.atan2(dot(local, axis), edge.arc.radius / scale - Math.sign(edge.bulge) * dot(local, normal));
  return 0.5 + turn / (4 * Math.atan(Math.abs(edge.bulge)));
}

export function projectBreakPoint(shape: Shape, point: Point): Point {
  return nearestStation(pathFrom(shape), point).point;
}

function slicedBulge(edge: CurvedPolylineSegment, low: number, high: number, start: Point, end: Point): number {
  if (low === 0 && high === 1) return edge.bulge;
  const bulge = Math.tan(Math.atan(edge.bulge) * (high - low));
  const [slice] = polylineSegments({ kind: "polyline", closed: false, vertices: [{ point: start, bulge }, { point: end, bulge: 0 }] });
  const precisionError = "Break cannot retain the sliced curve at this precision. Move the geometry nearer the origin or choose more widely spaced cuts.";
  if (slice.kind !== "arc") throw new Error(precisionError);
  const { axis, length } = slice.chord;
  const sagitta = Math.abs(bulge) * (length / 2);
  const shift = difference(slice.midpoint, pointAt(edge, (low + high) / 2));
  // Along-chord rounding has a different scale from the curvature normal to the chord.
  if (Math.abs(slice.arc.radius / edge.arc.radius - 1) > curvePrecision ||
      Math.abs(cross(shift, axis)) > sagitta * curvePrecision ||
      Math.abs(dot(shift, axis)) > length * curvePrecision) {
    throw new Error(precisionError);
  }
  return bulge;
}

function slicePolyline(shape: Polyline, edges: readonly Edge[], from: Station, to: Station): Polyline {
  const vertices: PolylineVertex[] = [];
  for (let index = from.index; index <= to.index; index++) {
    const edge = edges[index % edges.length];
    const low = index === from.index ? from.parameter : 0;
    const high = index === to.index ? to.parameter : 1;
    if (low === high) continue;
    const point = pointAt(edge, low);
    const bulge = edge.kind === "arc" ? slicedBulge(edge, low, high, point, pointAt(edge, high)) : 0;
    vertices.push({ point, bulge });
  }
  const terminalBulge = !shape.closed && to.index === edges.length ? shape.vertices.at(-1)!.bulge : 0;
  vertices.push({ point: to.point, bulge: terminalBulge });
  return { kind: "polyline", vertices, closed: false };
}

function slice(path: Path, shape: Shape, from: Station, to: Station): Shape {
  if (shape.kind === "polyline") return slicePolyline(shape, path.edges, from, to);
  if (shape.kind === "line") return { kind: "line", start: from.point, end: to.point };
  if (shape.kind !== "arc" && shape.kind !== "circle") throw new Error("Unsupported Break path.");
  const original = (path.edges[0] as RoundEdge).arc;
  const startAngle = normalizeAngle(original.startAngle + original.sweepAngle * from.parameter);
  const sweepAngle = ((to.index - from.index) + (to.parameter - from.parameter)) * original.sweepAngle;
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
  const a = nearestStation(path, first);
  const b = second ? nearestStation(path, second) : a;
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
  const start = { index: 0, parameter: 0, point: pointAt(path.edges[0], 0) };
  const end = { index: path.edges.length, parameter: 0, point: pointAt(path.edges.at(-1)!, 1) };
  if (comparison === 0 && (compareStations(from, start) === 0 || compareStations(from, end) === 0)) {
    return { pieces: [shape], projectedPoints, changed: false };
  }
  const pieces: Shape[] = [];
  if (compareStations(start, from) < 0) pieces.push(slice(path, shape, start, from));
  if (compareStations(to, end) < 0) pieces.push(slice(path, shape, to, end));
  return { pieces, projectedPoints, changed: true };
}
