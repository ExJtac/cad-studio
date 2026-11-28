import { finite } from "./analytic.ts";
import type { Point } from "./cad.ts";

// Keep the affine residual until the one world-coordinate rounding step.
// These two-term sums preserve nearby relative positions even when the high
// words of two placements have already rounded on a coarse coordinate grid.
type Coordinate = Readonly<{ high: number; low: number }>;
export type AffinePoint = Readonly<{ x: Coordinate; y: Coordinate }>;

function sum(a: number, b: number): Coordinate {
  const high = finite(a + b);
  const virtualB = high - a;
  const low = (a - (high - virtualB)) + (b - virtualB);
  return { high, low };
}

function add(a: Coordinate, b: Coordinate): Coordinate {
  const combined = sum(a.high, b.high);
  return sum(combined.high, combined.low + a.low + b.low);
}

const words = new DataView(new ArrayBuffer(8));
const upperSignificand = ~((1n << 27n) - 1n);
function leading(value: number): number {
  words.setFloat64(0, value);
  words.setBigUint64(0, words.getBigUint64(0) & upperSignificand);
  return words.getFloat64(0);
}

function multiply(a: Coordinate, b: number): Coordinate {
  if (b === 0) return { high: 0, low: 0 };
  if (b === 1 || b === -1) return { high: a.high * b, low: a.low * b };
  const product = finite(a.high * b);
  const aHigh = leading(a.high);
  const bHigh = leading(b);
  const aLow = a.high - aHigh;
  const bLow = b - bHigh;
  const residual = ((aHigh * bHigh - product) + aHigh * bLow + aLow * bHigh) + aLow * bLow;
  return sum(product, residual + a.low * b);
}

const negate = (value: Coordinate): Coordinate => ({ high: -value.high, low: -value.low });
export const affinePoint = (point: Point): AffinePoint => ({ x: { high: point.x, low: 0 }, y: { high: point.y, low: 0 } });
export const roundedPoint = (point: AffinePoint): Point => ({ x: point.x.high, y: point.y.high });
export const affineKey = (point: AffinePoint): string => `${point.x.high},${point.x.low},${point.y.high},${point.y.low}`;

export function affineAdd(a: AffinePoint, b: AffinePoint): AffinePoint {
  return { x: add(a.x, b.x), y: add(a.y, b.y) };
}

export function affineDelta(a: AffinePoint, b: AffinePoint): Point {
  return { x: add(a.x, negate(b.x)).high, y: add(a.y, negate(b.y)).high };
}

export function affineTransformOffset(point: Point, base: Point, offset: AffinePoint, scale: number, cos: number, sin: number, handedness: 1 | -1): AffinePoint {
  const x = multiply(sum(point.x, -base.x), scale);
  const y = multiply(sum(point.y, -base.y), handedness * scale);
  return {
    x: add(offset.x, add(multiply(x, cos), multiply(y, -sin))),
    y: add(offset.y, add(multiply(x, sin), multiply(y, cos))),
  };
}
