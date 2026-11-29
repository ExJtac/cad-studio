import type { Point } from "./cad.ts";

export class GeometryDomainError extends Error {}

export type ExactFraction = Readonly<{ numerator: bigint; denominator: bigint }>;

export const roundoff = 16 * Number.EPSILON;
export type LineFrame = Readonly<{ origin: Point; end: Point; axis: Point; length: number }>;
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;

export function finite(value: number): number {
  if (!Number.isFinite(value)) throw new GeometryDomainError("Geometry exceeds available numeric range.");
  return value;
}

export function checkRadialExtent(center: Point, radius: number): void {
  if (![2 * radius, center.x + radius, center.x - radius, center.y + radius, center.y - radius].every(Number.isFinite)) {
    throw new GeometryDomainError("Radial extent exceeds the numeric range.");
  }
  if (center.x + radius === center.x || center.x - radius === center.x ||
      center.y + radius === center.y || center.y - radius === center.y) {
    throw new GeometryDomainError("Radius is below the precision of the center coordinates.");
  }
}

export function difference(a: Point, b: Point): Point {
  return { x: finite(a.x - b.x), y: finite(a.y - b.y) };
}

export function alongAxis(base: Point, axis: Point, amount: number): Point {
  return { x: finite(base.x + axis.x * amount), y: finite(base.y + axis.y * amount) };
}

export function lineFrame(line: Readonly<{ start: Point; end: Point }>): LineFrame {
  const delta = difference(line.end, line.start);
  const length = finite(Math.hypot(delta.x, delta.y));
  if (!length) throw new GeometryDomainError("The segment has zero length.");
  return { origin: line.start, end: line.end, axis: { x: delta.x / length, y: delta.y / length }, length };
}

const ieee = new DataView(new ArrayBuffer(8));
const mantissaBit = 1n << 52n;

// Encode finite binary64 coordinates as exact integer multiples of 2^-1074.
export function lattice(value: number): bigint {
  ieee.setFloat64(0, value);
  const bits = ieee.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const mantissa = bits & (mantissaBit - 1n);
  const coefficient = exponent === 0 ? mantissa : (mantissa + mantissaBit) << BigInt(exponent - 1);
  return bits >> 63n ? -coefficient : coefficient;
}

export function coordinateStep(value: number): number {
  ieee.setFloat64(0,value);
  const exponent = Number((ieee.getBigUint64(0)>>52n)&0x7ffn);
  return 2**Math.max(-1074,exponent-1075);
}

export function exactDelta(a: Point, b: Point) {
  return { x: lattice(a.x) - lattice(b.x), y: lattice(a.y) - lattice(b.y) };
}

// Round an exact rational in coordinate lattice units (2^-1074) to binary64.
export function roundLatticeRatio(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) throw new GeometryDomainError("A coordinate ratio needs a nonzero denominator.");
  if (numerator === 0n) return 0;
  const negative = (numerator < 0n) !== (denominator < 0n);
  const magnitude = numerator < 0n ? -numerator : numerator;
  const divisor = denominator < 0n ? -denominator : denominator;
  const integer = magnitude/divisor;
  const shift = Math.max(0,integer.toString(2).length-53);
  const grid = divisor<<BigInt(shift);
  const significand = magnitude/grid;
  const remainder = magnitude%grid;
  const roundUp = remainder*2n > grid || (remainder*2n === grid && significand%2n !== 0n);
  const rounded = Number(significand+BigInt(roundUp))*2**(shift-1074);
  return finite(negative ? -rounded : rounded) || 0;
}

export function floorSquareRoot(value: bigint): bigint {
  if (value < 2n) return value;
  let root = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (;;) {
    const next = (root + value / root) / 2n;
    if (next >= root) return root;
    root = next;
  }
}

// Enclose a length at an integer scale below the world-coordinate lattice.
export function encloseLatticeLength(numerator: bigint, denominator: bigint, scale: bigint): readonly [bigint, bigint] {
  const scaled = numerator * scale * scale;
  const lower = floorSquareRoot(scaled / denominator);
  return [lower, lower * lower * denominator === scaled ? lower : lower + 1n];
}

// Round sqrt(numerator / denominator) in lattice units directly, without
// rounding the squared length first. Shallow constructions can make one ulp matter.
export function roundedLatticeLength(numerator: bigint, denominator: bigint): number {
  const root = floorSquareRoot(numerator / denominator);
  const step = 1n << BigInt(Math.max(0, root.toString(2).length - 53));
  const lower = root / step;
  const midpoint = (2n * lower + 1n) * step;
  const comparison = 4n * numerator - denominator * midpoint * midpoint;
  const roundUp = comparison > 0n || (comparison === 0n && lower % 2n !== 0n);
  const radius = roundLatticeRatio((lower + BigInt(roundUp)) * step, 1n);
  return radius;
}

export function latticeLength(numerator: bigint, denominator: bigint): number {
  if (numerator === 0n) return 0;
  const top = (value: bigint) => {
    const shift = Math.max(0, value.toString(2).length - 53);
    return { scale: shift, value: Number(value >> BigInt(shift)) };
  };
  const n = top(numerator);
  const d = top(denominator);
  const exponent = (n.scale - d.scale) / 2 - 1074;
  const base = Math.sqrt(n.value / d.value);
  const length = exponent < -1074 ? base * 2 ** (exponent + 1074) * Number.MIN_VALUE : base * 2 ** exponent;
  if (length === 0) throw new GeometryDomainError("The intersection is below available coordinate precision.");
  return finite(length);
}

export function orientation(first: Point, second: Point, sample: Point): -1 | 0 | 1 {
  const left = (second.x - first.x) * (sample.y - first.y);
  const right = (second.y - first.y) * (sample.x - first.x);
  const determinant = left - right;
  const error = roundoff * Math.abs(left) + roundoff * Math.abs(right);
  if (Math.abs(determinant) > error) return determinant > 0 ? 1 : -1;
  const axis = exactDelta(second, first);
  const arm = exactDelta(sample, first);
  const exact = axis.x * arm.y - axis.y * arm.x;
  return exact === 0n ? 0 : exact > 0n ? 1 : -1;
}

export function radialSide(center: Point, radius: number, point: Point): -1 | 0 | 1 {
  const distance = Math.hypot(point.x - center.x, point.y - center.y);
  if (!Number.isFinite(distance)) return 1;
  if (Math.abs(distance - radius) > roundoff * Math.max(distance, radius)) return distance > radius ? 1 : -1;
  const arm = exactDelta(point, center);
  const comparison = arm.x ** 2n + arm.y ** 2n - lattice(radius) ** 2n;
  return comparison === 0n ? 0 : comparison > 0n ? 1 : -1;
}

export function midpoint(a: Point, b: Point): Point {
  const half = (start: number, end: number) => {
    const delta = end - start;
    return Number.isFinite(delta) ? start + delta / 2 : start / 2 + end / 2;
  };
  return { x: half(a.x, b.x), y: half(a.y, b.y) };
}

export type SupportingLineIntersection =
  | Readonly<{ kind: "parallel"; coincident: boolean }>
  | Readonly<{ kind: "crossing"; first: number; second: number }>;

export function supportingLineIntersection(first: LineFrame, second: LineFrame): SupportingLineIntersection {
  const arm = difference(second.origin, first.origin);
  const determinant = cross(first.axis, second.axis);
  if (determinant === 0) {
    return { kind: "parallel", coincident: orientation(first.origin, first.end, second.origin) === 0 };
  }
  if (Math.abs(determinant) <= roundoff) throw new GeometryDomainError("The near-parallel supporting lines have no reliable intersection at this coordinate precision.");
  return {
    kind: "crossing",
    first: finite(cross(arm, second.axis) / determinant),
    second: finite(cross(arm, first.axis) / determinant),
  };
}
