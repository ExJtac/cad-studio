import { slicePolylineWidth } from "./polyline-width.ts";
import { cross, difference, dot, exactDelta, lattice, roundLatticeRatio } from "./analytic.ts";
import { pointAtEdge as pointAt, projectFiniteEdge, type EdgeParameter, type ProjectableEdge as Edge } from "./curve-projection.ts";
import type { Point } from "./cad.ts";
import { polylineSegments, type CurvedPolylineSegment, type Polyline, type PolylineVertex } from "./polyline.ts";

export type Path = Readonly<{ edges: readonly Edge[]; closed: boolean }>;
export type Station = Readonly<{ index: number; parameter: EdgeParameter; point: Point }>;
type Projection = Readonly<{ station: Station; distance: number; uncertainty: number; ambiguous: boolean }>;

const curvePrecision = Math.sqrt(Number.EPSILON);
const unit = lattice(1);
export const numericEdgeParameter = (parameter: EdgeParameter) => typeof parameter === "number"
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

export function compareParameters(a: EdgeParameter, b: EdgeParameter): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const { numerator } = stationSpan(b, a);
  return numerator > 0n ? 1 : numerator < 0n ? -1 : 0;
}

export const compareStations = (a: Station, b: Station) => a.index - b.index || compareParameters(a.parameter, b.parameter);

export function pathStation(path: Path, index: number, parameter: EdgeParameter, point: Point): Station {
  const next = index + 1;
  return parameter === 1 ? { index: path.closed ? next % path.edges.length : next, parameter: 0, point }
    : { index, parameter, point };
}

export function pathEndpoint(path: Path, end: boolean): Station {
  return end ? { index: path.edges.length, parameter: 0, point: pointAt(path.edges.at(-1)!, 1) }
    : { index: 0, parameter: 0, point: pointAt(path.edges[0], 0) };
}

export function nearestStation(path: Path, pick: Point, operation: "Break" | "Trim"): Station {
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new Error(`${operation} point coordinates must be finite.`);
  const projections: Projection[] = [];
  for (const [index, edge] of path.edges.entries()) {
    for (const {parameter,point,distance,uncertainty,ambiguous} of projectFiniteEdge(edge,pick)) {
      projections.push({ station: pathStation(path, index, parameter, point), distance, uncertainty, ambiguous });
    }
  }

  const best = projections.reduce<Projection | undefined>((current, candidate) =>
    !current || candidate.distance < current.distance ? candidate : current, undefined);
  if (!best) throw new Error(`${operation} cannot project this point within the available numeric range.`);
  if (best.ambiguous || projections.some(candidate =>
    (candidate.ambiguous || compareStations(best.station, candidate.station) !== 0) &&
    Math.abs(candidate.distance - best.distance) <= candidate.uncertainty + best.uncertainty)) {
    throw new Error(`The nearest ${operation.toLowerCase()} point is ambiguous. Pick closer to the intended segment, away from a crossing or curve center.`);
  }
  return best.station;
}

function slicedBulge(edge: CurvedPolylineSegment, low: number, high: number, start: Point, end: Point, operation: "Break" | "Trim"): number {
  if (low === 0 && high === 1) return edge.bulge;
  const bulge = Math.tan(Math.atan(edge.bulge) * (high - low));
  const [slice] = polylineSegments({ kind: "polyline", closed: false, vertices: [{ point: start, bulge }, { point: end, bulge: 0 }] });
  const precisionError = `${operation} cannot retain the sliced curve at this precision. Move the geometry nearer the origin or choose more widely spaced cuts.`;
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
  edge: Extract<Edge, { kind: "line" }>, low: EdgeParameter, high: EdgeParameter, start: Point, end: Point, operation: "Break" | "Trim",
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
    throw new Error(`${operation} cannot retain the wide segment direction at this precision. Move it nearer the origin or choose more widely spaced cuts.`);
  }
}

export function slicePolyline(shape: Polyline, edges: readonly Edge[], from: Station, to: Station, operation: "Break" | "Trim"): Polyline {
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
    const point = index === from.index ? from.point : pointAt(edge, numericEdgeParameter(low));
    const end = index === to.index ? to.point : pointAt(edge, numericEdgeParameter(high));
    const width = slicePolylineWidth(vertex.width, low, high, operation);
    if (width && edge.kind === "line") verifyWideLineSlice(edge, low, high, point, end, operation);
    const bulge = edge.kind === "arc" ? slicedBulge(edge, numericEdgeParameter(low), numericEdgeParameter(high), point, end, operation) : 0;
    vertices.push({ point, bulge, ...(width ? { width } : {}) });
  }
  const terminal = !shape.closed && to.index === edges.length ? shape.vertices.at(-1)! : { point: to.point, bulge: 0 };
  vertices.push(terminal);
  return { kind: "polyline", vertices, closed: false };
}
