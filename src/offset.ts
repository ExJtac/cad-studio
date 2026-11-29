import { cornerGapThroughDistance, rawOffsetEdges, rawOffsetRuns, signedNormalDistance, sourceOffsetSide, type OffsetGapMode } from "./offset-edges.ts";
import { offsetRunShape, offsetTopology } from "./offset-topology.ts";
export type { OffsetGapMode } from "./offset-edges.ts";
import { alongAxis, coordinateStep, cross, difference, dot, exactDelta, finite, lattice, lineFrame, orientation, radialSide, roundedLatticeLength, roundLatticeRatio, type LineFrame } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { arcEndpoints, samePoint } from "./geometry.ts";
import { angleComponents } from "./angles.ts";
import { projectFiniteEdge, type EdgeParameter } from "./curve-projection.ts";
import { bulgedSupportDistance, segmentDistanceBelow } from "./polyline-intersections.ts";
import { compareParameters } from "./path-slice.ts";
import { polylineSegments, type Polyline, type PolylineSegment } from "./polyline.ts";

const normalOf = (axis: Point): Point => ({ x: -axis.y, y: axis.x });
const distancePrecision = Math.sqrt(Number.EPSILON);
const precisionError = "The requested offset distance cannot be represented at these coordinates. Move geometry nearer the origin or use a representable distance.";

function requireDistance(achieved: number, distance: number, expected = distance): void {
  const relativeError = Math.abs(achieved - expected) / Math.abs(distance);
  if (!Number.isFinite(relativeError) || relativeError > distancePrecision) {
    throw new Error(precisionError);
  }
}

function verifyShift(frame: LineFrame, start: Point, end: Point, distance: number, translation = false): void {
  const normal = normalOf(frame.axis);
  for (const delta of [difference(start, frame.origin), difference(end, frame.end)]) {
    requireDistance(dot(delta, normal), distance);
    if (translation) requireDistance(dot(delta, frame.axis), distance, 0);
  }
}

function offsetPolyline(target: Polyline, edges: readonly PolylineSegment[], signedDistance: number, mode: OffsetGapMode): readonly Polyline[] {
  const raw = rawOffsetRuns(edges, target.closed, signedDistance, mode);
  if (!raw.length) return [];
  const dual = rawOffsetEdges(edges, -signedDistance).flatMap(edge => edge ? [edge.displaced] : []);
  return offsetTopology(raw, target, edges, dual, signedDistance).map(run => offsetRunShape(run, target));
}

export type OffsetRequest = Readonly<{ kind: "distance"; distance: number; side: Point } | { kind: "through"; point: Point }>;
export type OffsetOptions = Readonly<{ gapMode?: OffsetGapMode; eraseSource?: boolean; layer?: "source" | "current" }>;

function offsetLine(target: Extract<Shape, { kind: "line" }>, signed: number): Shape {
  const frame = lineFrame(target);
  const normal = normalOf(frame.axis);
  const start = alongAxis(target.start, normal, signed);
  const end = alongAxis(target.end, normal, signed);
  if (samePoint(start, end)) throw new Error("The offset would collapse the line at these coordinates.");
  const displaced = lineFrame({ start, end });
  verifyShift(frame, start, end, signed, true);
  requireDistance(displaced.length, frame.length);
  if (dot(frame.axis, displaced.axis) <= 0 || Math.abs(cross(frame.axis, displaced.axis)) > distancePrecision) {
    throw new Error(precisionError);
  }
  return { kind: "line", start, end };
}

function offsetRound(target: Extract<Shape, { kind: "circle" | "arc" }>, radius: number): Shape {
  if (radius <= 0) throw new Error("The offset would collapse the radius. Try a smaller distance.");
  const facts = { center: target.center, radius };
  return target.kind === "circle" ? { kind: "circle", ...facts }
    : { kind: "arc", ...facts, startAngle: target.startAngle, sweepAngle: target.sweepAngle };
}

const throughMiss = "The finite offset does not pass through that point. Pick nearer the middle of the source geometry.";
const throughZero = "Pick a through point away from the source geometry.";
const squared = (p: ReturnType<typeof exactDelta>) => p.x * p.x + p.y * p.y;

function curveThroughDistance(edge: PolylineSegment, pick: Point): number {
  if (edge.kind === "line") return signedNormalDistance(edge.start, exactDelta(edge.end, edge.start), pick);
  const scale = 1n << 128n;
  const [lower, upper] = bulgedSupportDistance(edge, pick, scale);
  const a = roundLatticeRatio(lower, scale);
  const b = roundLatticeRatio(upper, scale);
  if (a !== b) throw new Error(precisionError);
  return edge.bulge < 0 ? a : -a;
}

function polylineThroughDistances(edges: readonly PolylineSegment[], closed: boolean, pick: Point, mode: OffsetGapMode): readonly number[] {
  const projected = edges.flatMap((edge, index) => projectFiniteEdge(edge, pick).map(result => ({ index, ...result })));
  const nearest = projected.reduce<typeof projected[number] | undefined>(
    (best, candidate) => !best || candidate.distance < best.distance ? candidate : best, undefined,
  );
  if (!nearest) throw new Error("The Through point has no finite source projection.");
  if (nearest.distance === 0) throw new Error(throughZero);
  const candidates = projected.filter(candidate =>
    candidate.distance - nearest.distance <= candidate.uncertainty + nearest.uncertainty);
  const ambiguous = "The Through point is ambiguous near multiple source segments. Pick nearer the middle of one segment.";
  if (candidates.some(candidate => candidate.ambiguous)) throw new Error(ambiguous);
  const sourceIndexes = [...new Set(candidates.map(candidate => candidate.index))];
  const distances = new Set(sourceIndexes.map(index => curveThroughDistance(edges[index], pick)).filter(Boolean));
  if (sourceIndexes.length === 2) {
    const [first, last] = sourceIndexes;
    const corner = last === first + 1 ? [first, last] : closed && first === 0 && last === edges.length - 1 ? [last, first] : undefined;
    if (corner) {
      const [prior, next] = corner;
      const atCorner = candidates.some(result => result.index === prior && result.parameter === 1) &&
        candidates.some(result => result.index === next && result.parameter === 0);
      if (atCorner) {
        const distance = cornerGapThroughDistance(edges[prior], edges[next], pick, mode);
        if (distance) distances.add(distance);
      }
      return [...distances];
    }
  }
  if (distances.size > 1) throw new Error(ambiguous);
  return [...distances];
}

function meetsThrough(edge: PolylineSegment, point: Point): boolean {
  if (edge.kind === "line") {
    // Intersect the finite line with the coordinate rounding cell. Slab
    // bounds stay rational so a large X cell cannot hide a Y displacement.
    const direction = exactDelta(edge.end, edge.start);
    const arm = exactDelta(point, edge.start);
    let first: EdgeParameter = 0;
    let last: EdgeParameter = 1;
    for (const axis of ["x", "y"] as const) {
      const cell = 4n * lattice(coordinateStep(point[axis]));
      const delta = direction[axis];
      if (!delta) {
        if (arm[axis] < -cell || arm[axis] > cell) return false;
        continue;
      }
      const sign = delta > 0n ? 1n : -1n;
      const low = { numerator: sign * arm[axis] - cell, denominator: sign * delta };
      const high = { numerator: sign * arm[axis] + cell, denominator: sign * delta };
      if (compareParameters(low, first) > 0) first = low;
      if (compareParameters(high, last) < 0) last = high;
    }
    return compareParameters(first, last) <= 0;
  }
  // Bound rounding at the queried location, without the source span term
  // used to classify a nearest pick. The predicate uses the finite locus.
  const cell = lattice(coordinateStep(point.x)) + lattice(coordinateStep(point.y));
  return segmentDistanceBelow(edge, point, 4n * cell);
}

function arcMeetsThrough(arc: Extract<Shape, { kind: "arc" }>, point: Point): boolean {
  const angles = [arc.startAngle, arc.startAngle + arc.sweepAngle];
  const ray = exactDelta(point, arc.center);
  const [afterStart, beforeEnd] = angles.map((angle, index) => {
    const axis = angleComponents(angle);
    const cross = lattice(axis.x) * ray.y - lattice(axis.y) * ray.x;
    return index === 0 ? cross >= 0n : cross <= 0n;
  });
  if (arc.sweepAngle > 180 ? afterStart || beforeEnd : afterStart && beforeEnd) return true;
  return arcEndpoints(arc).some((endpoint, index) => {
    const angularRoundoff = angles[index] % 90 === 0 ? 0 : (8 * Number.EPSILON) * arc.radius;
    return (["x", "y"] as const).every(axis =>
      Math.abs(point[axis] - endpoint[axis]) <= angularRoundoff +
      4 * Math.max(coordinateStep(point[axis]), coordinateStep(endpoint[axis])));
  });
}

function countThroughHits(shapes: readonly Shape[], pick: Point): number {
  return shapes.filter(shape => {
    switch (shape.kind) {
      case "line": return meetsThrough(shape, pick);
      case "arc": return arcMeetsThrough(shape, pick);
      case "polyline": return polylineSegments(shape).some(edge => meetsThrough(edge, pick));
      case "circle": return true; // The radius was derived directly from this pick.
      default: return false;
    }
  }).length;
}

function verifyThrough(shapes: readonly Shape[], pick: Point): readonly Shape[] {
  if (!shapes.length) return shapes;
  const hits = countThroughHits(shapes, pick);
  if (!hits) throw new Error(throughMiss);
  if (hits > 1) throw new Error("Multiple offset contours are indistinguishable at the Through point. Pick nearer the middle of one segment.");
  return shapes;
}

function throughOffset(target: Shape, pick: Point, gapMode: OffsetGapMode): readonly Shape[] {
  switch (target.kind) {
    case "line": {
      const distance = signedNormalDistance(target.start, exactDelta(target.end, target.start), pick);
      if (!distance) throw new Error(throughZero);
      return verifyThrough([offsetLine(target, distance)], pick);
    }
    case "circle":
    case "arc": {
      const radius = roundedLatticeLength(squared(exactDelta(pick, target.center)), 1n);
      if (radius === target.radius) throw new Error(throughZero);
      return verifyThrough([offsetRound(target, radius)], pick);
    }
    case "polyline": {
      const edges = polylineSegments(target);
      const distances = polylineThroughDistances(edges, target.closed, pick, gapMode);
      if (!distances.length) throw new Error(throughZero);
      if (distances.length === 1) return verifyThrough(offsetPolyline(target, edges, distances[0], gapMode), pick);
      let solution: readonly Shape[] | undefined;
      for (const distance of distances) {
        const shapes = offsetPolyline(target, edges, distance, gapMode);
        const hits = countThroughHits(shapes, pick);
        if (hits > 1 || (hits && solution)) {
          throw new Error("The Through point admits more than one offset. Pick nearer the middle of one segment.");
        }
        if (hits) solution = shapes;
      }
      if (!solution) throw new Error(throughMiss);
      return solution;
    }
    default: throw new Error("Offset supports lines, circles, arcs and polylines.");
  }
}

export function offsetRequestGeometry(target: Shape, request: OffsetRequest, gapMode: OffsetGapMode = 0): readonly Shape[] {
  if (gapMode !== 0 && gapMode !== 1 && gapMode !== 2) throw new Error("Choose Offset gap 0 (sharp), 1 (fillet), or 2 (chamfer).");
  const pick = request.kind === "through" ? request.point : request.side;
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new Error("Offset coordinates must be finite.");
  if (request.kind === "through") return throughOffset(target, pick, gapMode);
  const distance = request.distance;
  if (!Number.isFinite(distance) || distance <= 0) throw new Error("Offset distance must be positive and finite.");
  switch (target.kind) {
    case "line": {
      const sign = orientation(target.start, target.end, pick);
      if (!sign) throw new Error("Pick a side away from the line.");
      return [offsetLine(target, sign * distance)];
    }
    case "circle":
    case "arc": {
      const sign = radialSide(target.center, target.radius, pick);
      if (!sign) throw new Error("Pick clearly inside or outside the circular geometry.");
      const radius = finite(target.radius + sign * distance);
      const result = offsetRound(target, radius);
      requireDistance(radius - target.radius, sign * distance);
      return [result];
    }
    case "polyline": {
      const edges = polylineSegments(target);
      return offsetPolyline(target, edges, sourceOffsetSide(edges, pick) * distance, gapMode);
    }
    default:
      throw new Error("Offset supports lines, circles, arcs and polylines.");
  }
}

export function offsetGeometry(target: Shape, distance: number, side: Point, gapMode?: OffsetGapMode): readonly Shape[] {
  return offsetRequestGeometry(target, { kind: "distance", distance, side }, gapMode);
}
