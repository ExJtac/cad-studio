import { encloseLatticeLength, exactDelta, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Entity, Point, Shape } from "./cad.ts";
import type { Polyline } from "./polyline.ts";

export type PolylineWidth = Readonly<{ start: number; end: number }>;

export const zeroPolylineWidth: PolylineWidth = Object.freeze({ start: 0, end: 0 });
type WidthOffset = Readonly<{ center: Point; left: Point; right: Point }>;
type WidthGeometry = Readonly<{
  polygons: readonly (readonly Point[])[]; offsets: readonly WidthOffset[];
  centerlinePieces: number; contourPoints: number;
}>;
const emptyGeometry: WidthGeometry = Object.freeze({ polygons: Object.freeze([]), offsets: Object.freeze([]), centerlinePieces: 0, contourPoints: 0 });
const cachedGeometry = new WeakMap<Polyline, WidthGeometry>();
const sublattice = 1n << 128n;
const accuracy = 1n << 26n;
const precision = "The polyline width cannot be represented at these coordinates. Move it nearer the origin or choose a representable width.";

type Vector = ReturnType<typeof exactDelta>;
type Cap = Readonly<{ left: Point; right: Point }>;
type Strip = Readonly<{
  direction: Vector; start: Cap; end: Cap; startWidth: number; endWidth: number;
}>;

const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y;
const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x;

export function normalizePolylineWidth(start: number, end: number): PolylineWidth | undefined {
  if (![start, end].every(value => Number.isFinite(value) && value >= 0)) {
    throw new GeometryDomainError("Polyline start and end widths must be finite and nonnegative.");
  }
  return start || end ? Object.freeze({ start: start || 0, end: end || 0 }) : undefined;
}

export function scalePolylineWidth(width: PolylineWidth, factor: number): PolylineWidth | undefined {
  const start = width.start * factor;
  const end = width.end * factor;
  if ((width.start > 0 && start === 0) || (width.end > 0 && end === 0)) throw new GeometryDomainError(precision);
  return normalizePolylineWidth(start, end);
}

export function hasPolylineWidths(polyline: Polyline): boolean {
  return polyline.vertices.some(({ width }) => width !== undefined && (width.start > 0 || width.end > 0));
}

export function requireWidthlessPolyline(shape: Shape | Entity, operation: string) {
  if (shape.kind === "polyline" && hasPolylineWidths(shape)) {
    throw new GeometryDomainError(`${operation} does not support polylines with widths. Set all widths to zero in Properties or keep the polyline unchanged.`);
  }
}

function cap(center: Point, width: number, direction: Vector, normSquared: bigint): Cap {
  if (width === 0) return { left: center, right: center };
  const full = lattice(width);
  const denominatorSquared = 4n * normSquared;
  const normal = { x: -direction.y, y: direction.x };
  const offset = (side: bigint): Point => {
    const coordinate = (axis: keyof Point) => {
      const component = side * normal[axis] * full;
      const [lo, hi] = encloseLatticeLength(component * component, denominatorSquared, sublattice);
      const sign = component < 0n ? -1n : 1n;
      const centerUnits = lattice(center[axis]);
      const base = centerUnits * sublattice;
      const value = roundLatticeRatio(base + sign * lo, sublattice);
      if (value !== roundLatticeRatio(base + sign * hi, sublattice)) throw new GeometryDomainError(precision);
      const actual = sign * (lattice(value) - centerUnits);
      const scaledSquared = (actual * accuracy) ** 2n * denominatorSquared;
      if ((component !== 0n && actual <= 0n) ||
          scaledSquared < (component * (accuracy - 1n)) ** 2n ||
          scaledSquared > (component * (accuracy + 1n)) ** 2n) throw new GeometryDomainError(precision);
      return value;
    };
    return Object.freeze({ x: coordinate("x"), y: coordinate("y") });
  };
  return { left: offset(1n), right: offset(-1n) };
}

function strip(start: Point, end: Point, width: PolylineWidth): Strip {
  const direction = exactDelta(end, start);
  const squared = dot(direction, direction);
  if (squared === 0n) throw new GeometryDomainError("A wide polyline segment needs two distinct points.");
  const first = cap(start, width.start, direction, squared);
  const last = cap(end, width.end, direction, squared);
  // Rounding a broad cap must not hide a lost or reversed short segment.
  for (const side of ["left", "right"] as const) {
    const along = dot(direction, exactDelta(last[side], first[side]));
    const error = (along - squared) * accuracy;
    if (error < -squared || error > squared) throw new GeometryDomainError(precision);
  }
  return { direction, start: first, end: last, startWidth: width.start, endWidth: width.end };
}

export const polylineWidthInk = (polyline: Polyline) => widthGeometry(polyline).polygons;
export const polylineWidthOffsets = (polyline: Polyline) => widthGeometry(polyline).offsets;
export function polylineWidthComplexity(polyline: Polyline) {
  const { polygons, centerlinePieces, contourPoints } = widthGeometry(polyline);
  return { contourCount: polygons.length, centerlinePieces, contourPoints };
}

function widthGeometry(polyline: Polyline): WidthGeometry {
  const cached = cachedGeometry.get(polyline);
  if (cached) return cached;
  const { vertices, closed } = polyline;
  const count = closed ? vertices.length : vertices.length - 1;
  if (!vertices.some(({ width }, index) => index < count && width && (width.start !== 0 || width.end !== 0))) {
    if (Object.isFrozen(polyline)) cachedGeometry.set(polyline, emptyGeometry);
    return emptyGeometry;
  }

  const strips = new Map<number, Strip>();
  const polygons: (readonly Point[])[] = [];
  const offsets: WidthOffset[] = [];
  for (const [index, vertex] of vertices.entries()) {
    if (index >= count) break;
    const width = vertex.width && normalizePolylineWidth(vertex.width.start, vertex.width.end);
    if (!width) continue;
    if (vertex.bulge !== 0) {
      throw new GeometryDomainError("Curved polyline segments only support zero width. Set both widths to zero.");
    }
    const next = vertices[(index + 1) % vertices.length];
    const piece = strip(vertex.point, next.point, width);
    strips.set(index, piece);
    const { start, end } = piece;
    if (width.start > 0) offsets.push(Object.freeze({ center: vertex.point, ...start }));
    if (width.end > 0) offsets.push(Object.freeze({ center: next.point, ...end }));
    polygons.push(Object.freeze([
      start.right, end.right, ...(width.end > 0 ? [end.left] : []), ...(width.start > 0 ? [start.left] : []),
    ]));
  }

  // Each strip is butt capped. Only an actual turn with two nonzero
  // incident widths needs a wedge on the outside of the turn.
  for (const [index, next] of strips) {
    if (index === 0 && !closed) continue;
    const prior = strips.get((index - 1 + count) % count);
    if (!prior || prior.endWidth === 0 || next.startWidth === 0) continue;
    const turn = cross(prior.direction, next.direction);
    if (turn === 0n) continue;
    const center = vertices[index].point;
    const side = turn > 0n ? "right" : "left";
    const first = prior.end[side];
    const last = next.start[side];
    if (cross(exactDelta(first, center), exactDelta(last, center)) * turn <= 0n) throw new GeometryDomainError(precision);
    // Every contour winds like the strips. A single nonzero fill is a
    // union even when the bevel overlaps a nonadjacent strip.
    polygons.push(Object.freeze(turn > 0n ? [center, first, last] : [center, last, first]));
  }
  const contourPoints = polygons.reduce((total, points) => total + points.length, 0);
  const result = Object.freeze({
    polygons: Object.freeze(polygons), offsets: Object.freeze(offsets),
    centerlinePieces: count - strips.size, contourPoints,
  });
  if (Object.isFrozen(polyline)) cachedGeometry.set(polyline, result);
  return result;
}
