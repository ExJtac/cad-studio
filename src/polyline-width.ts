import { encloseLatticeLength, exactDelta, GeometryDomainError, lattice, roundLatticeRatio, type ExactFraction } from "./analytic.ts";
import type { Entity, Point, Shape } from "./cad.ts";
import { polylineSegments, polylineSegmentTangent, type Polyline } from "./polyline.ts";
import { curvedWidthPatches, widthRailExtrema, type RadialWidthPatch } from "./polyline-width-curve.ts";
import { maximumExpansionCost, vectorPathCommandCost } from "./ink-geometry.ts";

export type WidthInkPatch = Readonly<{kind: "polygon"; points: readonly Point[]}> | RadialWidthPatch;

export type PolylineWidth = Readonly<{ start: number; end: number }>;

export const zeroPolylineWidth: PolylineWidth = Object.freeze({ start: 0, end: 0 });
type WidthOffset = Readonly<{ center: Point; left: Point; right: Point }>;
type WidthGeometry = Readonly<{
  patches: readonly WidthInkPatch[]; extentPoints: readonly Point[]; offsets: readonly WidthOffset[];
  centerlinePieces: number; pathCost: number;
}>;
const emptyGeometry: WidthGeometry = Object.freeze({ patches: Object.freeze([]), extentPoints: Object.freeze([]), offsets: Object.freeze([]), centerlinePieces: 0, pathCost: 0 });
const cachedGeometry = new WeakMap<Polyline, WidthGeometry>();
const unit = lattice(1);
const sublattice = 1n << 128n;
const accuracy = 1n << 26n;
const precision = "The polyline width cannot be represented at these coordinates. Move it nearer the origin or choose a representable width.";

type Vector = ReturnType<typeof exactDelta>;
type Cap = Readonly<{ left: Point; right: Point }>;
type Strip = Readonly<{
  startDirection: Vector; endDirection: Vector; start: Cap; end: Cap; startWidth: number; endWidth: number;
}>;

const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y;
const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x;

export function normalizePolylineWidth(start: number, end: number): PolylineWidth | undefined {
  if (![start, end].every(value => Number.isFinite(value) && value >= 0)) {
    throw new GeometryDomainError("Polyline start and end widths must be finite and nonnegative.");
  }
  return start || end ? Object.freeze({ start: start || 0, end: end || 0 }) : undefined;
}

// An exact convex width in coordinate-lattice units over the given denominator.
export function polylineWidthNumerator(width: PolylineWidth, numerator: bigint, denominator: bigint): bigint {
  const start = lattice(width.start);
  return start * denominator + (lattice(width.end) - start) * numerator;
}

function widthAt(width: PolylineWidth, parameter: number | ExactFraction, operation: "Break" | "Trim" | "Extend" | "Offset"): number {
  if (parameter === 0) return width.start;
  if (parameter === 1) return width.end;
  const fraction = typeof parameter === "number" ? { numerator: lattice(parameter), denominator: unit } : parameter;
  const numerator = polylineWidthNumerator(width, fraction.numerator, fraction.denominator);
  const extrapolating = operation === "Extend" || operation === "Offset";
  if (extrapolating && numerator <= 0n) return 0;
  let value: number;
  try {
    value = roundLatticeRatio(numerator, fraction.denominator);
  } catch (error) {
    if (!extrapolating || !(error instanceof GeometryDomainError)) throw error;
    throw new GeometryDomainError(`${operation} exceeds available width precision. Choose a shorter operation distance or retain a narrower source segment.`, { cause: error });
  }
  if (!extrapolating && numerator > 0n && value === 0) {
    throw new GeometryDomainError(`${operation} cannot represent the positive width at this cut. Choose cuts farther from the zero-width end or increase the source width.`);
  }
  const error = lattice(value) * fraction.denominator - numerator;
  if ((error < 0n ? -error : error) * accuracy > numerator) {
    throw new GeometryDomainError(extrapolating
      ? `${operation} cannot retain the extrapolated positive width at this precision. Choose a different distance or adjust the original taper.`
      : `${operation} cannot retain the width at this cut within available precision. Choose a different cut or increase the source width.`);
  }
  return value;
}

export function slicePolylineWidth(width: PolylineWidth | undefined, low: number | ExactFraction, high: number | ExactFraction, operation: "Break" | "Trim"): PolylineWidth | undefined {
  if (!width || (low === 0 && high === 1)) return width;
  return normalizePolylineWidth(widthAt(width, low, operation), widthAt(width, high, operation));
}

export function extendPolylineWidth(width: PolylineWidth | undefined, station: ExactFraction, endpoint: "start" | "end"): PolylineWidth | undefined {
  if (!width) return;
  const extended = widthAt(width, station, "Extend");
  return endpoint === "start" ? normalizePolylineWidth(extended, width.end) : normalizePolylineWidth(width.start, extended);
}

export function offsetWidthAt(width: PolylineWidth | undefined, station: number | ExactFraction): number {
  return width ? widthAt(width, station, "Offset") : 0;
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

function cap(center: Point, width: number, direction: Vector, normSquared: bigint, curved = false): Cap {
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
      if (curved) {
        // A circular tangent can be nearly cardinal even for ordinary
        // authored arcs. Test absolute component error against the local
        // half-width, so near-zero normal projections need not move a full ULP.
        const actualScaled = actual * sublattice;
        if (2n * accuracy * (hi - actualScaled) > full * sublattice ||
            2n * accuracy * (actualScaled - lo) > full * sublattice) throw new GeometryDomainError(precision);
        return value;
      }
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
  return { startDirection: direction, endDirection: direction, start: first, end: last, startWidth: width.start, endWidth: width.end };
}

export const polylineWidthInk = (polyline: Polyline) => widthGeometry(polyline).patches;
export const polylineWidthExtentPoints = (polyline: Polyline) => widthGeometry(polyline).extentPoints;
export const polylineWidthOffsets = (polyline: Polyline) => widthGeometry(polyline).offsets;
export function polylineWidthComplexity(polyline: Polyline) {
  const { centerlinePieces, pathCost } = widthGeometry(polyline);
  return { centerlinePieces, pathCost };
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
  const patches: WidthInkPatch[] = [];
  let pathCost = 0;
  const record = (patch: WidthInkPatch) => {
    // Budget the actual compound serializer command stream before retaining
    // additional patches or computing their analytic extent points.
    pathCost += patch.kind === "polygon"
      ? vectorPathCommandCost(0) + patch.points.length * vectorPathCommandCost(2)
      : vectorPathCommandCost(0) + 2 * vectorPathCommandCost(2)
        + (patch.outer.subdivisions + (patch.inner?.subdivisions ?? 0)) * vectorPathCommandCost(6);
    if (pathCost > maximumExpansionCost) throw new GeometryDomainError("The polyline width path exceeds the geometry planning budget. Use fewer segments or a broader taper.");
    patches.push(patch);
  };
  const polygon = (points: Point[]) => record(Object.freeze({ kind: "polygon", points: Object.freeze(points) }));
  const offsets: WidthOffset[] = [];
  const segments = polylineSegments(polyline);
  for (const [index, vertex] of vertices.entries()) {
    if (index >= count) break;
    const width = vertex.width && normalizePolylineWidth(vertex.width.start, vertex.width.end);
    if (!width) continue;
    const next = vertices[(index + 1) % vertices.length];
    const arc = segments[index];
    let piece: Strip;
    if (arc.kind === "arc") {
      const startDirection = polylineSegmentTangent(arc, 0);
      const endDirection = polylineSegmentTangent(arc, 1);
      const start = cap(vertex.point, width.start, startDirection, dot(startDirection, startDirection), true);
      const end = cap(next.point, width.end, endDirection, dot(endDirection, endDirection), true);
      piece = { startDirection, endDirection, start, end, startWidth: width.start, endWidth: width.end };
      const curved = curvedWidthPatches(arc, width, [start, end]);
      curved.patches.forEach(record);
      offsets.push(...curved.sections);
    } else {
      piece = strip(vertex.point, next.point, width);
      const { start, end } = piece;
      polygon([start.right, end.right, ...(width.end > 0 ? [end.left] : []), ...(width.start > 0 ? [start.left] : [])]);
    }
    strips.set(index, piece);
    if (width.start > 0) offsets.push(Object.freeze({ center: vertex.point, ...piece.start }));
    if (width.end > 0) offsets.push(Object.freeze({ center: next.point, ...piece.end }));
  }

  // Each strip is butt capped. Only an actual turn with two nonzero
  // incident widths needs a wedge on the outside of the turn.
  for (const [index, next] of strips) {
    if (index === 0 && !closed) continue;
    const prior = strips.get((index - 1 + count) % count);
    if (!prior || prior.endWidth === 0 || next.startWidth === 0) continue;
    const turn = cross(prior.endDirection, next.startDirection);
    if (turn === 0n) continue;
    const center = vertices[index].point;
    const side = turn > 0n ? "right" : "left";
    const first = prior.end[side];
    const last = next.start[side];
    const firstOffset = exactDelta(first, center);
    const lastOffset = exactDelta(last, center);
    const wedge = cross(firstOffset, lastOffset);
    // Nearly tangent curved joins can share one realized cap ray when the
    // tiny transverse displacement rounds away within the cap's width budget.
    if (wedge === 0n && dot(firstOffset, lastOffset) > 0n) continue;
    if (wedge * turn <= 0n) throw new GeometryDomainError(precision);
    // Every contour winds like the strips. A single nonzero fill is a
    // union even when the bevel overlaps a nonadjacent strip.
    polygon(turn > 0n ? [center, first, last] : [center, last, first]);
  }
  const extentPoints = patches.flatMap(patch => patch.kind === "polygon" ? patch.points : [
    ...widthRailExtrema(patch.outer), ...(patch.inner ? widthRailExtrema(patch.inner) : [patch.center!]),
  ]);
  const result = Object.freeze({
    patches: Object.freeze(patches), extentPoints: Object.freeze(extentPoints), offsets: Object.freeze(offsets),
    centerlinePieces: count - strips.size, pathCost,
  });
  if (Object.isFrozen(polyline)) cachedGeometry.set(polyline, result);
  return result;
}
