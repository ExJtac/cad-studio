import { requireWidthlessPolyline } from "./polyline-width.ts";
import { alongAxis, cross, difference, dot, exactDelta, finite, lineFrame, orientation, radialSide, roundoff, type LineFrame } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { samePoint } from "./geometry.ts";
import { polylineSegments, type Polyline } from "./polyline.ts";

type PathEdge = LineFrame & Readonly<{ index: number; minX: number; maxX: number; minY: number; maxY: number }>;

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

function pathEdges(points: readonly Point[], closed: boolean): readonly PathEdge[] {
  const count = closed ? points.length : points.length - 1;
  return Array.from({ length: count }, (_, index) => {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    if (samePoint(start, end)) throw new Error("An offset edge would collapse at available coordinate precision.");
    return {
      ...lineFrame({ start, end }), index,
      minX: Math.min(start.x, end.x), maxX: Math.max(start.x, end.x),
      minY: Math.min(start.y, end.y), maxY: Math.max(start.y, end.y),
    };
  });
}

function withinEdgeBounds(edge: PathEdge, point: Point): boolean {
  return point.x >= edge.minX && point.x <= edge.maxX && point.y >= edge.minY && point.y <= edge.maxY;
}

function edgesIntersect(first: PathEdge, second: PathEdge): boolean {
  const a = orientation(first.origin, first.end, second.origin);
  const b = orientation(first.origin, first.end, second.end);
  const c = orientation(second.origin, second.end, first.origin);
  const d = orientation(second.origin, second.end, first.end);
  return (a * b < 0 && c * d < 0) ||
    (a === 0 && withinEdgeBounds(first, second.origin)) || (b === 0 && withinEdgeBounds(first, second.end)) ||
    (c === 0 && withinEdgeBounds(second, first.origin)) || (d === 0 && withinEdgeBounds(second, first.end));
}

function hasIntersections(edges: readonly PathEdge[], checkPair: (a: PathEdge, b: PathEdge) => boolean): boolean {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const edge of edges) {
    minX = Math.min(minX, edge.minX);
    maxX = Math.max(maxX, edge.maxX);
    minY = Math.min(minY, edge.minY);
    maxY = Math.max(maxY, edge.maxY);
  }
  const byX = maxX - minX >= maxY - minY;
  const [low, high, otherLow, otherHigh] = byX ? ["minX", "maxX", "minY", "maxY"] as const : ["minY", "maxY", "minX", "maxX"] as const;
  const ordered = [...edges].sort((a, b) => a[low] - b[low]);
  for (let i = 0; i < ordered.length; i++) {
    const first = ordered[i];
    for (let j = i + 1; j < ordered.length && ordered[j][low] <= first[high]; j++) {
      const second = ordered[j];
      if (second[otherLow] > first[otherHigh] || first[otherLow] > second[otherHigh]) continue;
      if (checkPair(first, second) && edgesIntersect(first, second)) return true;
    }
  }
  return false;
}

function requireSimple(edges: readonly PathEdge[], closed: boolean, label: string): void {
  const joins = closed ? edges.length : edges.length - 1;
  for (let i = 0; i < joins; i++) {
    const first = edges[i];
    const second = edges[(i + 1) % edges.length];
    if (dot(first.axis, second.axis) < 0 && orientation(first.origin, first.end, second.end) === 0) {
      throw new Error(`${label} contains a reversing corner.`);
    }
  }
  const checkedPair = (first: PathEdge, second: PathEdge) => {
    const separation = Math.abs(first.index - second.index);
    return separation !== 1 && (!closed || separation !== edges.length - 1);
  };
  if (hasIntersections(edges, checkedPair)) {
    throw new Error(`${label} crosses or touches itself. This offset requires a different distance or polyline.`);
  }
}

function loopOrientation(points: readonly Point[]): -1 | 0 | 1 {
  const origin = points[0];
  let twiceArea = 0;
  let magnitude = 0;
  for (let i = 1; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const left = (a.x - origin.x) * (b.y - origin.y);
    const right = (a.y - origin.y) * (b.x - origin.x);
    twiceArea += left - right;
    magnitude += Math.abs(left) + Math.abs(right);
  }
  if (Math.abs(twiceArea) > roundoff * points.length * magnitude) return twiceArea > 0 ? 1 : -1;
  let exact = 0n;
  for (let i = 1; i + 1 < points.length; i++) {
    const a = exactDelta(points[i], origin);
    const b = exactDelta(points[i + 1], origin);
    exact += a.x * b.y - a.y * b.x;
  }
  return exact === 0n ? 0 : exact > 0n ? 1 : -1;
}

function closedSide(edges: readonly PathEdge[], pick: Point): 1 | -1 {
  let winding = 0;
  for (const edge of edges) {
    const side = orientation(edge.origin, edge.end, pick);
    if (side === 0 && withinEdgeBounds(edge, pick)) throw new Error("Pick a side away from the polyline boundary.");
    if (edge.origin.y <= pick.y && edge.end.y > pick.y && side > 0) winding++;
    else if (edge.origin.y > pick.y && edge.end.y <= pick.y && side < 0) winding--;
  }
  return winding === 0 ? -1 : 1;
}

function openSide(edges: readonly PathEdge[], pick: Point): 1 | -1 {
  let best = Infinity;
  let sides = new Set<number>();
  for (const edge of edges) {
    const x = pick.x - edge.origin.x;
    const y = pick.y - edge.origin.y;
    const projection = x * edge.axis.x + y * edge.axis.y;
    if (Number.isNaN(projection)) throw new Error("The side point exceeds available numeric range.");
    const nearest = projection <= 0 ? edge.origin : projection >= edge.length ? edge.end : alongAxis(edge.origin, edge.axis, projection);
    const gap = Math.hypot(pick.x - nearest.x, pick.y - nearest.y);
    if (!Number.isFinite(gap)) continue;
    const sameDistance = Number.isFinite(best) && Math.abs(gap - best) <= roundoff * Math.max(gap, best);
    if (gap < best && !sameDistance) sides = new Set();
    if (gap < best || sameDistance) {
      best = Math.min(best, gap);
      sides.add(orientation(edge.origin, edge.end, pick));
    }
  }
  if (!Number.isFinite(best)) throw new Error("The side point exceeds available numeric range.");
  if (sides.size !== 1 || sides.has(0)) throw new Error("The offset side is ambiguous. Pick nearer one side of a straight segment.");
  return sides.has(1) ? 1 : -1;
}

function joinedPoint(point: Point, previous: LineFrame, next: LineFrame, distance: number): Point {
  const before = normalOf(previous.axis);
  const after = normalOf(next.axis);
  const bisector = { x: before.x + after.x, y: before.y + after.y };
  const denominator = 1 + dot(before, after);
  if (denominator > 0.5) return alongAxis(point, bisector, finite(distance / denominator));
  const length = Math.hypot(bisector.x, bisector.y);
  if (length <= roundoff) throw new Error("A reversing or near-reversing corner has no reliable mitered offset.");
  return alongAxis(point, { x: bisector.x / length, y: bisector.y / length }, finite(distance / (length / 2)));
}

function offsetPolyline(target: Polyline, distance: number, pick: Point): Polyline {
  const { closed, vertices } = target;
  const points = vertices.map(vertex => vertex.point);
  if (polylineSegments(target).some(segment => segment.kind === "arc")) {
    throw new Error("Offset requires straight polyline segments. Select a straight polyline or a separate arc.");
  }
  if (points.length < (closed ? 3 : 2)) throw new Error("The source polyline has too few vertices to offset.");
  const original = pathEdges(points, closed);
  requireSimple(original, closed, "The source polyline");
  const loop = closed ? loopOrientation(points) : 1;
  if (loop === 0) throw new Error("The source polyline encloses no area.");
  const pickedSide = closed ? closedSide(original, pick) : openSide(original, pick);
  const side = closed ? loop * pickedSide : pickedSide;
  const signed = side * distance;
  const result = points.map((point, index) => {
    if (!closed && index === 0) return alongAxis(point, normalOf(original[0].axis), signed);
    if (!closed && index === points.length - 1) return alongAxis(point, normalOf(original.at(-1)!.axis), signed);
    return joinedPoint(point, original[(index - 1 + original.length) % original.length], original[index], signed);
  });
  if (result.some((point, index) => samePoint(point, points[index]))) throw new Error(precisionError);
  const output = pathEdges(result, closed);
  for (let i = 0; i < output.length; i++) {
    const before = original[i];
    const after = output[i];
    if (dot(before.axis, after.axis) <= roundoff) {
      throw new Error("The offset would collapse or reverse a polyline edge. Try a smaller distance.");
    }
    verifyShift(before, after.origin, after.end, signed);
    if (Math.abs(cross(before.axis, after.axis)) > distancePrecision) throw new Error(precisionError);
  }
  requireSimple(output, closed, "The offset polyline");
  const sourceSet = new Set(original);
  if (hasIntersections([...original, ...output], (first, second) => sourceSet.has(first) !== sourceSet.has(second))) {
    throw new Error("The offset would cross or touch the source polyline. Try a smaller distance.");
  }
  if (closed) {
    const nesting = pickedSide === 1 ? closedSide(original, result[0]) : closedSide(output, points[0]);
    if (nesting !== 1 || loopOrientation(result) !== loop) throw new Error("The offset would collapse or invert the polyline loop.");
  }
  return { kind: "polyline", vertices: result.map((point, i) => ({ point, bulge: vertices[i].bulge })), closed };
}

export function offsetGeometry(target: Shape, distance: number, side: Point): Shape {
  requireWidthlessPolyline(target, "Offset");
  if (!Number.isFinite(distance) || distance <= 0) throw new Error("Offset distance must be positive and finite.");
  if (!Number.isFinite(side.x) || !Number.isFinite(side.y)) throw new Error("Offset side coordinates must be finite.");
  switch (target.kind) {
    case "line": {
      const sign = orientation(target.start, target.end, side);
      if (!sign) throw new Error("Pick a side away from the line.");
      const frame = lineFrame(target);
      const normal = normalOf(frame.axis);
      const signed = sign * distance;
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
    case "circle":
    case "arc": {
      const sign = radialSide(target.center, target.radius, side);
      if (!sign) throw new Error("Pick clearly inside or outside the circular geometry.");
      const radius = finite(target.radius + sign * distance);
      if (radius <= 0) throw new Error("The offset would collapse the radius. Try a smaller distance.");
      requireDistance(radius - target.radius, sign * distance);
      const facts = { center: target.center, radius };
      return target.kind === "circle" ? { kind: "circle", ...facts }
        : { kind: "arc", ...facts, startAngle: target.startAngle, sweepAngle: target.sweepAngle };
    }
    case "polyline":
      return offsetPolyline(target, distance, side);
    default:
      throw new Error("Offset supports lines, circles, arcs and simple straight polylines.");
  }
}
