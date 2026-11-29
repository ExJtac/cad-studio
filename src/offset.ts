import { rawOffsetEdges, rawOffsetRuns, sourceOffsetSide, type OffsetGapMode } from "./offset-edges.ts";
import { offsetRunShape, offsetTopology } from "./offset-topology.ts";
export type { OffsetGapMode } from "./offset-edges.ts";
import { alongAxis, cross, difference, dot, finite, lineFrame, orientation, radialSide, type LineFrame } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { samePoint } from "./geometry.ts";
import { polylineSegments, type Polyline } from "./polyline.ts";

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

function offsetPolyline(target: Polyline, distance: number, pick: Point, mode: OffsetGapMode): readonly Polyline[] {
  const edges = polylineSegments(target);
  const signedDistance = sourceOffsetSide(edges, pick) * distance;
  const raw = rawOffsetRuns(edges, target.closed, signedDistance, mode);
  if (!raw.length) return [];
  const dual = rawOffsetEdges(edges, -signedDistance).flatMap(edge => edge ? [edge.displaced] : []);
  return offsetTopology(raw, target, edges, dual, signedDistance).map(run => offsetRunShape(run, target));
}

export function offsetGeometry(target: Shape, distance: number, side: Point, gapMode: OffsetGapMode = 0): readonly Shape[] {
  if (gapMode !== 0 && gapMode !== 1 && gapMode !== 2) throw new Error("Choose Offset gap 0 (sharp), 1 (fillet), or 2 (chamfer).");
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
      return [{ kind: "line", start, end }];
    }
    case "circle":
    case "arc": {
      const sign = radialSide(target.center, target.radius, side);
      if (!sign) throw new Error("Pick clearly inside or outside the circular geometry.");
      const radius = finite(target.radius + sign * distance);
      if (radius <= 0) throw new Error("The offset would collapse the radius. Try a smaller distance.");
      requireDistance(radius - target.radius, sign * distance);
      const facts = { center: target.center, radius };
      return [target.kind === "circle" ? { kind: "circle", ...facts }
        : { kind: "arc", ...facts, startAngle: target.startAngle, sweepAngle: target.sweepAngle }];
    }
    case "polyline":
      return offsetPolyline(target, distance, side, gapMode);
    default:
      throw new Error("Offset supports lines, circles, arcs and polylines.");
  }
}
