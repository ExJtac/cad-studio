import { requireWidthlessPolyline } from "./polyline-width.ts";
import { alongAxis, cross, difference, dot, finite, GeometryDomainError, lineFrame, orientation, roundoff, supportingLineIntersection, type LineFrame } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { samePoint } from "./geometry.ts";

type Line = Extract<Shape, { kind: "line" }>;
type Arc = Extract<Shape, { kind: "arc" }>;
export type CornerEnd = "start" | "end";
export type CornerPick = Readonly<{ endpoint: CornerEnd }> | Readonly<{ point: Point }>;
export type CornerOperation =
  | Readonly<{ kind: "fillet"; radius: number }>
  | Readonly<{ kind: "chamfer"; firstDistance: number; secondDistance: number }>;
type Ray = Readonly<{ axis: Point; endpoint: CornerEnd; length: number }>;
type CornerGeometry = Readonly<{ first: Line; second: Line; join?: Line | Arc }>;

export const cornerPrecision = Math.sqrt(Number.EPSILON);
const precisionError = "The corner cannot retain its requested geometry at these coordinates. Move it nearer the origin or use a representable size.";
const perpendicular = ({ x, y }: Point): Point => ({ x: -y, y: x });
const angleOf = ({ x, y }: Point): number => normalizeAngle(Math.atan2(y, x) * 180 / Math.PI);

function checkedSize(size: number, label: string): number {
  if (!Number.isFinite(size) || size < 0) throw new GeometryDomainError(`${label} must be finite and nonnegative.`);
  return size;
}

function retainedRay(frame: LineFrame, at: number, pick: CornerPick): Ray {
  const tolerance = roundoff * Math.max(frame.length, Math.abs(at));
  let endpoint: CornerEnd;
  if ("endpoint" in pick) {
    endpoint = pick.endpoint;
    if (endpoint !== "start" && endpoint !== "end") throw new GeometryDomainError("Choose a retained start or end endpoint.");
  } else {
    if (!Number.isFinite(pick.point.x) || !Number.isFinite(pick.point.y)) throw new GeometryDomainError("Corner pick coordinates must be finite.");
    const position = finite(dot(difference(pick.point, frame.origin), frame.axis));
    if (Math.abs(position - at) <= tolerance) throw new GeometryDomainError("Pick farther from the corner on the part of the line to retain.");
    endpoint = position > at ? "end" : "start";
  }
  const signed = (endpoint === "start" ? 0 : frame.length) - at;
  if (Math.abs(signed) <= tolerance || ("point" in pick && (endpoint === "end" ? signed < 0 : signed > 0))) {
    throw new GeometryDomainError("The selected side has no retained line endpoint. Choose the part of the line away from the corner.");
  }
  const sign = Math.sign(signed);
  return { axis: { x: frame.axis.x * sign, y: frame.axis.y * sign }, endpoint, length: Math.abs(signed) };
}

function checkedContact(corner: Point, ray: Ray, distance: number): Point {
  if (distance === 0) return corner;
  const point = alongAxis(corner, ray.axis, distance);
  const shift = difference(point, corner);
  if (Math.abs(dot(shift, ray.axis) / distance - 1) > cornerPrecision ||
      Math.abs(cross(shift, ray.axis) / distance) > cornerPrecision) throw new GeometryDomainError(precisionError);
  return point;
}

function retainedLine(original: Line, ray: Ray, contact: Point, distance: number): Line {
  if (ray.length - distance <= roundoff * Math.max(ray.length, distance) || samePoint(original[ray.endpoint], contact)) {
    throw new GeometryDomainError("The requested corner leaves no positive retained line length. Use a smaller size.");
  }
  return ray.endpoint === "start" ? { kind: "line", start: original.start, end: contact } :
    { kind: "line", start: contact, end: original.end };
}

function verifySupport(frame: LineFrame, position: Point, size: number): void {
  const error = Math.abs(cross(difference(position, frame.origin), frame.axis));
  if (error > size * cornerPrecision) throw new GeometryDomainError(precisionError);
}

export function cornerGeometry(
  first: Shape, second: Shape, firstPick: CornerPick, secondPick: CornerPick,
  operation: CornerOperation, trim = true,
): CornerGeometry {
  requireWidthlessPolyline(first, "Fillet and Chamfer");
  requireWidthlessPolyline(second, "Fillet and Chamfer");
  if (first.kind !== "line" || second.kind !== "line") throw new GeometryDomainError("Fillet and Chamfer currently require two straight line entities.");
  const sizes = cornerSizes(operation);
  if (!trim && sizes[0] === 0 && sizes[1] === 0) return { first, second };

  const firstFrame = lineFrame(first);
  const secondFrame = lineFrame(second);
  const intersection = supportingLineIntersection(firstFrame, secondFrame);
  if (intersection.kind === "parallel") {
    throw new GeometryDomainError(intersection.coincident ? "Coincident lines cannot form an isolated corner." : "Parallel lines do not form a corner.");
  }
  const corner = alongAxis(firstFrame.origin, firstFrame.axis, intersection.first);
  return solveCorner(first, second, firstFrame, secondFrame, corner,
    retainedRay(firstFrame, intersection.first, firstPick), retainedRay(secondFrame, intersection.second, secondPick),
    operation, sizes, trim);
}

export function cornerSizes(operation: CornerOperation): readonly [number, number] {
  if (operation.kind === "fillet") {
    const radius = checkedSize(operation.radius, "Fillet radius");
    return [radius, radius];
  }
  return [checkedSize(operation.firstDistance, "First chamfer distance"),
    checkedSize(operation.secondDistance, "Second chamfer distance")];
}

export function linkedCornerGeometry(first: Line, second: Line, operation: CornerOperation, sizes: readonly [number, number]): CornerGeometry {
  const firstFrame = lineFrame(first);
  const secondFrame = lineFrame(second);
  if (orientation(first.start, first.end, second.end) === 0) {
    throw new GeometryDomainError("Collinear edges do not form an isolated corner.");
  }
  return solveCorner(first, second, firstFrame, secondFrame, first.end,
    retainedRay(firstFrame, firstFrame.length, { endpoint: "start" }),
    retainedRay(secondFrame, 0, { endpoint: "end" }), operation, sizes, true);
}

function solveCorner(
  first: Line, second: Line, firstFrame: LineFrame, secondFrame: LineFrame, corner: Point,
  firstRay: Ray, secondRay: Ray, operation: CornerOperation, [firstLength, secondLength]: readonly [number, number], trim: boolean,
): CornerGeometry {
  let firstDistance = firstLength;
  let secondDistance = secondLength;
  if (operation.kind === "fillet" && firstLength > 0) {
    const a = firstRay.axis;
    const b = secondRay.axis;
    const sinHalf = Math.hypot(a.x - b.x, a.y - b.y) / 2;
    const cosHalf = Math.hypot(a.x + b.x, a.y + b.y) / 2;
    firstDistance = secondDistance = finite(firstLength * (cosHalf / sinHalf));
  }
  const firstContact = checkedContact(corner, firstRay, firstDistance);
  const secondContact = checkedContact(corner, secondRay, secondDistance);

  // Check the shared corner and both contact points against the actual supporting lines.
  const precisionScale = Math.max(firstLength, secondLength);
  const supportScale = precisionScale || Math.min(firstRay.length, secondRay.length);
  verifySupport(firstFrame, firstContact, supportScale);
  verifySupport(secondFrame, secondContact, supportScale);

  const result: { first: Line; second: Line; join?: Line | Arc } = trim
    ? { first: retainedLine(first, firstRay, firstContact, firstDistance), second: retainedLine(second, secondRay, secondContact, secondDistance) }
    : { first, second };
  if (firstLength === 0 && secondLength === 0) return result;
  if (samePoint(firstContact, secondContact)) throw new GeometryDomainError(precisionError);
  if (operation.kind === "chamfer") {
    result.join = { kind: "line", start: firstContact, end: secondContact };
    return result;
  }

  const turn = Math.sign(cross(firstRay.axis, secondRay.axis));
  const firstNormal = perpendicular(firstRay.axis);
  const secondNormal = perpendicular(secondRay.axis);
  const firstRadial = { x: -turn * firstNormal.x, y: -turn * firstNormal.y };
  const secondRadial = { x: turn * secondNormal.x, y: turn * secondNormal.y };
  const center = alongAxis(firstContact, firstNormal, turn * firstLength);
  const startAngle = angleOf(turn < 0 ? firstRadial : secondRadial);
  const sweepAngle = Math.atan2(Math.abs(cross(firstRay.axis, secondRay.axis)), -dot(firstRay.axis, secondRay.axis)) * (180 / Math.PI);
  if (sweepAngle <= 0 || sweepAngle >= 180) throw new GeometryDomainError(precisionError);
  const checkTangent = (contact: Point, angle: number) => {
    const projected = alongAxis(center, angleComponents(angle), firstLength);
    const delta = difference(projected, contact);
    if (Math.hypot(delta.x, delta.y) > firstLength * cornerPrecision) throw new GeometryDomainError(precisionError);
  };
  checkTangent(firstContact, angleOf(firstRadial));
  checkTangent(secondContact, angleOf(secondRadial));
  result.join = { kind: "arc", center, radius: firstLength, startAngle, sweepAngle };
  return result;
}
