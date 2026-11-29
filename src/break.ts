import { slicePolylineWidth } from "./polyline-width.ts";
import { cross, difference, dot, exactDelta, lattice, roundLatticeRatio } from "./analytic.ts";
import { pointAtEdge as pointAt, projectFiniteEdge, type EdgeParameter, type ProjectableEdge as Edge } from "./curve-projection.ts";
import { normalizeAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineSegments, type CurvedPolylineSegment, type Polyline, type PolylineVertex } from "./polyline.ts";

type Path = Readonly<{ edges: readonly Edge[]; closed: boolean }>;
type Station = Readonly<{ index: number; parameter: EdgeParameter; point: Point }>;
type Projection = Readonly<{ station: Station; distance: number; uncertainty: number; ambiguous: boolean }>;

const curvePrecision = Math.sqrt(Number.EPSILON);
const lengthBetween = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const unit = lattice(1);
const numeric = (parameter: EdgeParameter) => typeof parameter === "number"
  ? parameter : roundLatticeRatio(parameter.numerator * unit, parameter.denominator);

const ratio = (parameter: EdgeParameter) => typeof parameter === "number"
  ? { numerator: lattice(parameter), denominator: unit } : parameter;

function stationSpan(low: EdgeParameter, high: EdgeParameter) {
  const first = ratio(low);
  const last = ratio(high);
  return {
    numerator: last.numerator * first.denominator - first.numerator * last.denominator,
    denominator: first.denominator * last.denominator,
  };
}

function compareParameters(a: EdgeParameter, b: EdgeParameter): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const { numerator } = stationSpan(b, a);
  return numerator > 0n ? 1 : numerator < 0n ? -1 : 0;
}

const compareStations = (a: Station, b: Station) => a.index - b.index || compareParameters(a.parameter, b.parameter);

function pathFrom(shape: Shape): Path {
  switch (shape.kind) {
    case "line": return { edges: [shape], closed: false };
    case "polyline": return { edges: polylineSegments(shape), closed: shape.closed };
    case "arc": return { edges: [{ kind: "round", arc: shape }], closed: false };
    case "circle": return { edges: [{ kind: "round", arc: { ...shape, kind: "arc", startAngle: 0, sweepAngle: 360 } }], closed: true };
    default: throw new Error("Break requires a line, arc, circle or polyline.");
  }
}

function nearestStation(path: Path, pick: Point): Station {
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new Error("Break point coordinates must be finite.");
  const projections: Projection[] = [];
  for (const [index, edge] of path.edges.entries()) {
    for (const {parameter,point,distance,uncertainty,ambiguous} of projectFiniteEdge(edge,pick)) {
      const next = index+1;
      const station = parameter === 1 ? {index:path.closed ? next%path.edges.length : next,parameter:0,point}
        : {index,parameter,point};
      projections.push({station,distance,uncertainty,ambiguous});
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

function verifyWideLineSlice(
  edge: Extract<Edge, { kind: "line" }>, low: EdgeParameter, high: EdgeParameter, start: Point, end: Point,
) {
  const { numerator, denominator } = stationSpan(low, high);
  const source = exactDelta(edge.end, edge.start);
  const achieved = exactDelta(end, start);
  const x = source.x * numerator;
  const y = source.y * numerator;
  const errorX = achieved.x * denominator - x;
  const errorY = achieved.y * denominator - y;
  // A valid-looking new line can tilt after projecting a short cut at large
  // coordinates. Its cap normals must retain the original segment direction.
  if (((errorX ** 2n + errorY ** 2n) << 52n) > x ** 2n + y ** 2n) {
    throw new Error("Break cannot retain the wide segment direction at this precision. Move it nearer the origin or choose more widely spaced cuts.");
  }
}

function slicePolyline(shape: Polyline, edges: readonly Edge[], from: Station, to: Station): Polyline {
  const vertices: PolylineVertex[] = [];
  for (let index = from.index; index <= to.index; index++) {
    const sourceIndex = index % edges.length;
    const edge = edges[sourceIndex];
    const low = index === from.index ? from.parameter : 0;
    const high = index === to.index ? to.parameter : 1;
    if (compareParameters(low, high) === 0) continue;
    const vertex = shape.vertices[sourceIndex];
    if (low === 0 && high === 1) {
      vertices.push(vertex);
      continue;
    }
    const point = index === from.index ? from.point : pointAt(edge, numeric(low));
    const end = index === to.index ? to.point : pointAt(edge, numeric(high));
    const width = slicePolylineWidth(vertex.width, low, high);
    if (width && edge.kind === "line") verifyWideLineSlice(edge, low, high, point, end);
    const bulge = edge.kind === "arc" ? slicedBulge(edge, numeric(low), numeric(high), point, end) : 0;
    vertices.push({ point, bulge, ...(width ? { width } : {}) });
  }
  const terminal = !shape.closed && to.index === edges.length ? shape.vertices.at(-1)! : { point: to.point, bulge: 0 };
  vertices.push(terminal);
  return { kind: "polyline", vertices, closed: false };
}

function slice(path: Path, shape: Shape, from: Station, to: Station): Shape {
  if (shape.kind === "polyline") return slicePolyline(shape, path.edges, from, to);
  if (shape.kind === "line") return { kind: "line", start: from.point, end: to.point };
  if (shape.kind !== "arc" && shape.kind !== "circle") throw new Error("Unsupported Break path.");
  const original = (path.edges[0] as Extract<Edge,{kind:"round"}>).arc;
  const startAngle = normalizeAngle(original.startAngle + original.sweepAngle * numeric(from.parameter));
  const sweepAngle = ((to.index - from.index) + (numeric(to.parameter) - numeric(from.parameter))) * original.sweepAngle;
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
