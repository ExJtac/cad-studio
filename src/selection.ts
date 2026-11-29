import { splineRegionHit } from "./spline.ts";
import { widthPatchContains, widthRailPoint } from "./polyline-width-curve.ts";
import { includesArcAngle } from "./angles.ts";
import { ellipseAxisIntersections, ellipsePointAt, type Ellipse } from "./ellipse.ts";
import { Bezier } from "bezier-js";
import type { InkPath } from "./typography.ts";
import { glyphEdges } from "./ink-geometry.ts";
import { visibleProjectedEntities } from "./blocks.ts";
import { bounds, type CadDocument, type Point } from "./cad.ts";
import { direction, samePoint, shapeOutline, type OutlinePrimitive } from "./geometry.ts";
import { polylineArcPoint, polylineArcQuadrants, type CurvedPolylineSegment } from "./polyline.ts";

export type RegionSelectionMode = "window" | "crossing";
type Box = NonNullable<ReturnType<typeof bounds>>;
type Axis = "x" | "y";
type Interval = readonly [number, number];
type SampleCurve = (parameter: number) => Point;
type AxisStops = Readonly<Record<Axis, readonly number[]>>;

const axes: readonly Axis[] = ["x", "y"];
const axisBounds = (box: Box, axis: Axis): Interval => axis === "x" ? [box.minX, box.maxX] : [box.minY, box.maxY];
const otherAxis = (axis: Axis): Axis => axis === "x" ? "y" : "x";
const within = (value: number, first: number, second: number) => value >= Math.min(first, second) && value <= Math.max(first, second);
const containsPoint = (box: Box, p: Point) => within(p.x, box.minX, box.maxX) && within(p.y, box.minY, box.maxY);
const containsBox = (outer: Box, item: Box) => (
  item.minX >= outer.minX && item.maxX <= outer.maxX && item.minY >= outer.minY && item.maxY <= outer.maxY
);
const overlaps = (a: Box, b: Box) => a.maxX >= b.minX && b.maxX >= a.minX && a.maxY >= b.minY && b.maxY >= a.minY;

function segmentParameter(start: number, end: number, coordinate: number): number {
  const delta = end - start;
  if (Number.isFinite(delta)) return (coordinate - start) / delta;
  const scale = Math.max(Math.abs(start), Math.abs(end));
  return (coordinate / scale - start / scale) / (end / scale - start / scale);
}

function segmentCrosses(box: Box, start: Point, end: Point): boolean {
  let first = 0;
  let last = 1;
  for (const axis of axes) {
    const [low, high] = axisBounds(box, axis);
    if (start[axis] === end[axis]) {
      if (!within(start[axis], low, high)) return false;
      continue;
    }
    const a = segmentParameter(start[axis], end[axis], low);
    const b = segmentParameter(start[axis], end[axis], high);
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return false;
  }
  return true;
}

function windingOfLine(start: Point, end: Point, point: Point): number {
  const enters = start.y <= point.y && point.y < end.y;
  const exits = end.y <= point.y && point.y < start.y;
  if (!enters && !exits) return 0;
  const t = segmentParameter(start.y, end.y, point.y);
  const intersectionX = start.x * (1 - t) + end.x * t;
  return intersectionX > point.x ? enters ? 1 : -1 : 0;
}

function pathCrosses(box: Box, points: readonly Point[], closed: boolean, filled = false): boolean {
  const sample = { x: box.minX, y: box.minY };
  let winding = 0;
  const segments = closed ? points.length : points.length - 1;
  for (let index = 0; index < segments; index++) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    if (segmentCrosses(box, start, end)) return true;
    if (filled) winding += windingOfLine(start, end, sample);
  }
  return winding !== 0;
}

function circleCrosses(box: Box, center: Point, radius: number): boolean {
  const nearX = Math.max(box.minX - center.x, center.x - box.maxX, 0);
  const nearY = Math.max(box.minY - center.y, center.y - box.maxY, 0);
  const farX = Math.max(Math.abs(box.minX - center.x), Math.abs(box.maxX - center.x));
  const farY = Math.max(Math.abs(box.minY - center.y), Math.abs(box.maxY - center.y));
  return Math.hypot(nearX, nearY) <= radius && radius <= Math.hypot(farX, farY);
}

function ellipseCrosses(box: Box, ellipse: Ellipse): boolean {
  if (containsPoint(box, ellipsePointAt(ellipse, 0)) || containsPoint(box, ellipsePointAt(ellipse, 1))) return true;
  return axes.some(axis => axisBounds(box, axis).some(boundary =>
    ellipseAxisIntersections(ellipse, axis, boundary).some(point => containsPoint(box, point))));
}

function arcCrosses(box: Box, arc: Extract<OutlinePrimitive, { kind: "arc" }>): boolean {
  if (containsPoint(box, arc.start) || containsPoint(box, arc.end)) return true;
  for (const axis of axes) {
    const other = otherAxis(axis);
    const [low, high] = axisBounds(box, other);
    for (const fixed of axisBounds(box, axis)) {
      const signed = (fixed - arc.center[axis]) / arc.radius;
      if (Math.abs(signed) > 1) continue;
      const extent = arc.radius * Math.sqrt((1 - signed) * (1 + signed));
      for (const opposite of [arc.center[other] - extent, arc.center[other] + extent]) {
        if (!within(opposite, low, high)) continue;
        const point = axis === "x" ? { x: fixed, y: opposite } : { x: opposite, y: fixed };
        if (!samePoint(arc.center, point) && includesArcAngle(arc, direction(arc.center, point))) return true;
      }
    }
  }
  return false;
}

function monotoneStops(curve: Bezier): { x: number[]; y: number[] } {
  const extrema = curve.extrema();
  const stops = (axis: Axis) => [0, ...new Set(extrema[axis].filter(t => t > 0 && t < 1).sort((a, b) => a - b)), 1];
  return { x: stops("x"), y: stops("y") };
}

function pointAtAxis(sample: SampleCurve, axis: Axis, value: number, start: number, end: number): Point {
  const a = sample(start);
  const b = sample(end);
  if (value === a[axis]) return a;
  if (value === b[axis]) return b;
  const increasing = b[axis] > a[axis];
  // Each interval is monotone. Bisect the parameter until it can no longer be subdivided.
  for (let iteration = 0; iteration < 54; iteration++) {
    const middle = (start + end) / 2;
    if (middle === start || middle === end) break;
    const p = sample(middle);
    if (p[axis] === value) return p;
    if ((p[axis] < value) === increasing) start = middle;
    else end = middle;
  }
  return sample((start + end) / 2);
}

function sampledCurveCrosses(
  box: Box, sample: SampleCurve, stops: AxisStops, constantSpan?: (axis: Axis, boundary: number) => Interval | undefined,
): boolean {
  if (containsPoint(box, sample(stops.x[0])) || containsPoint(box, sample(stops.x.at(-1)!))) return true;
  for (const axis of axes) {
    const other = otherAxis(axis);
    const [low, high] = axisBounds(box, other);
    for (const boundary of axisBounds(box, axis)) {
      for (let index = 1; index < stops[axis].length; index++) {
        const t0 = stops[axis][index - 1];
        const t1 = stops[axis][index];
        const first = sample(t0);
        const last = sample(t1);
        if (!within(boundary, first[axis], last[axis])) continue;
        if (first[axis] === last[axis]) {
          if (within(first[other], low, high) || within(last[other], low, high)) return true;
          const span = constantSpan?.(axis, boundary);
          if (span && span[0] <= high && span[1] >= low) return true;
        } else {
          const intersection = pointAtAxis(sample, axis, boundary, t0, t1);
          if (within(intersection[other], low, high)) return true;
        }
      }
    }
  }
  return false;
}

function bezierCrosses(box: Box, curve: Bezier, stops: AxisStops): boolean {
  return sampledCurveCrosses(box, t => curve.get(t), stops, (axis, boundary) => {
    if (!curve.points.every(point => point[axis] === boundary)) return;
    const span = curve.bbox()[otherAxis(axis)];
    return [span.min, span.max];
  });
}

function bulgeCrosses(box: Box, segment: CurvedPolylineSegment): boolean {
  const stops = [...new Set([0, 1, ...polylineArcQuadrants(segment).map(item => item.parameter)])].sort((a, b) => a - b);
  return sampledCurveCrosses(box, t => polylineArcPoint(segment, t), { x: stops, y: stops });
}

function windingOfBezier(curve: Bezier, stops: readonly number[], point: Point): number {
  let winding = 0;
  for (let index = 1; index < stops.length; index++) {
    const t0 = stops[index - 1];
    const t1 = stops[index];
    const first = curve.get(t0).y;
    const last = curve.get(t1).y;
    const enters = first <= point.y && point.y < last;
    const exits = last <= point.y && point.y < first;
    if ((enters || exits) && pointAtAxis(t => curve.get(t), "y", point.y, t0, t1).x > point.x) winding += enters ? 1 : -1;
  }
  return winding;
}

export function inkCrosses(box: Box, paths: readonly InkPath[]): boolean {
  const sample = { x: box.minX, y: box.minY };
  let winding = 0;
  for (const path of paths) {
    if (!overlaps(box, path.bbox)) continue;
    if (containsBox(box, path.bbox)) return true;
    for (const edge of glyphEdges(path)) {
      if (edge.kind === "line") {
        if (segmentCrosses(box, edge.start, edge.end)) return true;
        winding += windingOfLine(edge.start, edge.end, sample);
      } else {
        const stops = monotoneStops(edge.curve);
        if (bezierCrosses(box, edge.curve, stops)) return true;
        winding += windingOfBezier(edge.curve, stops.y, sample);
      }
    }
  }
  return winding !== 0;
}

function outlineCrosses(box: Box, item: OutlinePrimitive): boolean {
  switch (item.kind) {
    case "path": return pathCrosses(box, item.points, item.closed, item.filled);
    case "width-ink": return item.patches.some(patch => {
      if (patch.kind === "polygon") return pathCrosses(box, patch.points, true, true);
      const { outer, inner, center } = patch;
      return widthPatchContains(patch, { x: box.minX, y: box.minY }) ||
        segmentCrosses(box, outer.first, inner?.first ?? center!) ||
        segmentCrosses(box, outer.last, inner?.last ?? center!) ||
        sampledCurveCrosses(box, t => widthRailPoint(outer, t), outer.stops) ||
        (inner !== undefined && sampledCurveCrosses(box, t => widthRailPoint(inner, t), inner.stops));
    });
    case "ellipse": return ellipseCrosses(box, item);
    case "spline": return splineRegionHit(item, box, false, segmentCrosses);
    case "circle": return circleCrosses(box, item.center, item.radius);
    case "arc": return arcCrosses(box, item);
    case "curve-path": return item.segments.some(segment => segment.kind === "line"
      ? segmentCrosses(box, segment.start, segment.end) : bulgeCrosses(box, segment));
    case "glyphs": return inkCrosses(box, item.paths);
  }
}

export function selectInRegion(document: CadDocument, first: Point, second: Point, mode: RegionSelectionMode): readonly string[] {
  if (![first.x, first.y, second.x, second.y].every(Number.isFinite)) throw new Error("Selection region coordinates must be finite.");
  const box = {
    minX: Math.min(first.x, second.x), minY: Math.min(first.y, second.y),
    maxX: Math.max(first.x, second.x), maxY: Math.max(first.y, second.y),
  };
  const selected: string[] = [];
  for (const group of visibleProjectedEntities(document)) {
    const extent = bounds(group.members.map(member => member.entity))!;
    if (containsBox(box, extent) || (overlaps(box, extent) && (mode === "crossing"
      ? group.members.some(member => shapeOutline(member.entity).some(primitive => outlineCrosses(box, primitive)))
      : group.members.every(({ entity }) => entity.kind === "spline"
        ? splineRegionHit(entity, box, true, segmentCrosses) : containsBox(box, bounds([entity])!))))) {
      selected.push(group.owner.id);
    }
  }
  return selected;
}
