import { cross, difference, dot, exactDelta, finite, latticeLength, roundoff } from "./analytic.ts";
import { normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";

export const reflectionPrecision = Math.sqrt(Number.EPSILON);
export const reflectionPrecisionError = "Mirror cannot preserve the geometry at these coordinates. Move it nearer the origin or choose a different axis.";

export function reflectionFrame(first: Point, second: Point) {
  const reversed = first.x > second.x || (first.x === second.x && first.y > second.y);
  const [start, end] = reversed ? [second, first] : [first, second];
  const delta = difference(end, start);
  const largest = Math.max(Math.abs(delta.x), Math.abs(delta.y));
  if (largest === 0) throw new Error("Mirror axis points must differ.");
  const scaled = { x: delta.x / largest, y: delta.y / largest };
  const length = Math.hypot(scaled.x, scaled.y);
  const axis = { x: scaled.x / length, y: scaled.y / length };
  const normal = { x: -axis.y, y: axis.x };
  const heading = Math.atan2(axis.y, axis.x) * (180 / Math.PI);
  let exactAxis: ReturnType<typeof exactDelta> | undefined;

  function signedDistance(point: Point): number {
    if (delta.x === 0) return finite((start.x - point.x) * axis.y);
    if (delta.y === 0) return finite((point.y - start.y) * axis.x);
    const arm = difference(point, start);
    const left = axis.x * arm.y;
    const right = axis.y * arm.x;
    const estimate = left - right;
    const uncertainty = roundoff * Math.abs(left) + roundoff * Math.abs(right);
    if (Math.abs(estimate) * reflectionPrecision > uncertainty) return finite(estimate);

    exactAxis ??= exactDelta(end, start);
    const exactArm = exactDelta(point, start);
    const determinant = exactAxis.x * exactArm.y - exactAxis.y * exactArm.x;
    if (determinant === 0n) return 0;
    const magnitude = latticeLength(determinant ** 2n, exactAxis.x ** 2n + exactAxis.y ** 2n);
    return determinant < 0n ? -magnitude : magnitude;
  }

  const halfDifference = (a: number, b: number) => {
    const d = a - b;
    return Number.isFinite(d) ? d / 2 : a / 2 - b / 2;
  };

  const subtractTwice = (coordinate: number, offset: number) => {
    const displacement = 2 * offset;
    return finite(Number.isFinite(displacement) ? coordinate - displacement : coordinate - offset - offset);
  };
  function reflect(point: Point, verify: boolean): Point {
    const distance = signedDistance(point);
    if (distance === 0) return point;
    const x = normal.x * distance;
    const y = normal.y * distance;
    const reflected = { x: subtractTwice(point.x, x), y: subtractTwice(point.y, y) };
    if (verify) {
      const achieved = { x: halfDifference(point.x, reflected.x) / distance, y: halfDifference(point.y, reflected.y) / distance };
      if (Math.abs(dot(achieved, normal) - 1) > reflectionPrecision || Math.abs(cross(achieved, normal)) > reflectionPrecision) {
        throw new Error(reflectionPrecisionError);
      }
    }
    return reflected;
  }

  return {
    project: (point: Point) => reflect(point, true),
    vector: (vector: Point): Point => {
      const distance = finite(dot(vector, normal));
      return { x: subtractTwice(vector.x, normal.x * distance), y: subtractTwice(vector.y, normal.y * distance) };
    },
    sample: (point: Point) => reflect(point, false),
    angle: (angle: number) => normalizeAngle(2 * heading - angle),
    verifySegment(from: Point, to: Point, newFrom: Point, newTo: Point): void {
      const original = difference(to, from);
      const size = finite(Math.hypot(original.x, original.y));
      if (size === 0) throw new Error(reflectionPrecisionError);
      const direction = { x: original.x / size, y: original.y / size };
      const distance = 2 * dot(direction, normal);
      const mapped = difference(newTo, newFrom);
      const error = Math.hypot(
        mapped.x / size - (direction.x - distance * normal.x),
        mapped.y / size - (direction.y - distance * normal.y),
      );
      if (error > reflectionPrecision) throw new Error(reflectionPrecisionError);
    },
  };
}

export type ReflectionFrame = ReturnType<typeof reflectionFrame>;
