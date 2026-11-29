import { finite, floorSquareRoot, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";

export type TangentCircleSource = Extract<Shape, { kind: "line" | "circle" }>;
export type TangencyPick = Readonly<{ source: TangentCircleSource; pick: Point }>;
type IntegerPoint = Readonly<{ x: bigint; y: bigint }>;
type Line = Readonly<{ kind: "line"; origin: IntegerPoint; direction: IntegerPoint; lengthSquared: bigint; pick: IntegerPoint }>;
type Round = Readonly<{ kind: "circle"; origin: IntegerPoint; radius: bigint; pick: IntegerPoint }>;
type Source = Line | Round;
type Interval = Readonly<{ lo: bigint; hi: bigint }>;
type Center = Readonly<{ x: Interval; y: Interval }>;
type TangentRoundBranch = Readonly<{ side: bigint; offsetSign: number }>;

export const tangentPrecision = "Tangent circle cannot retain its center or contacts at available coordinate precision. Try a different radius or move the geometry nearer the origin.";
export const tangentAmbiguous = "More than one tangent circle is equally close at available precision. Pick closer to the intended tangent contacts.";
// Bounds enact construction arithmetic below the binary64 coordinate lattice.
// Topology uses the original integers, never the rounded bounds.
const work = 1n << 128n;
const square = (value: bigint) => value * value;
const norm = ({ x, y }: IntegerPoint) => square(x) + square(y);
const minus = (a: IntegerPoint, b: IntegerPoint): IntegerPoint => ({ x: a.x - b.x, y: a.y - b.y });
const determinant = (a: IntegerPoint, b: IntegerPoint) => a.x * b.y - a.y * b.x;
const dot = (a: IntegerPoint, b: IntegerPoint) => a.x * b.x + a.y * b.y;
const sign = (n: bigint) => n < 0n ? -1 : n > 0n ? 1 : 0;
const integerPoint = (p: Point): IntegerPoint => ({ x: lattice(finite(p.x)), y: lattice(finite(p.y)) });
const exact = (value: bigint): Interval => ({ lo: value, hi: value });
const add = (a: Interval, b: Interval): Interval => ({ lo: a.lo + b.lo, hi: a.hi + b.hi });
const multiply = (a: Interval, n: bigint): Interval =>
  n < 0n ? { lo: a.hi * n, hi: a.lo * n } : { lo: a.lo * n, hi: a.hi * n };

function divide(a: Interval, denominator: bigint): Interval {
  if (denominator < 0n) return divide(multiply(a, -1n), -denominator);
  const lo = a.lo / denominator - (a.lo % denominator < 0n ? 1n : 0n);
  const hi = a.hi / denominator + (a.hi % denominator > 0n ? 1n : 0n);
  return { lo, hi };
}

function squareBounds(a: Interval): Interval {
  if (a.lo >= 0n) return { lo: square(a.lo), hi: square(a.hi) };
  if (a.hi <= 0n) return { lo: square(a.hi), hi: square(a.lo) };
  return { lo: 0n, hi: square(a.lo) > square(a.hi) ? square(a.lo) : square(a.hi) };
}

function root(a: Interval): Interval {
  if (a.hi < 0n) throw new GeometryDomainError(tangentPrecision);
  const lo = floorSquareRoot(a.lo > 0n ? a.lo : 0n);
  const hi = floorSquareRoot(a.hi);
  return { lo, hi: square(hi) === a.hi ? hi : hi + 1n };
}

const scaled = (n: bigint) => exact(n * work);
const scaledRoot = (n: bigint) => root(scaled(n * work));

function centerFrom(origin: IntegerPoint, dx: Interval, dy: Interval, divisor: bigint): Center {
  return { x: add(scaled(origin.x), divide(dx, divisor)), y: add(scaled(origin.y), divide(dy, divisor)) };
}

function parseTangentPick({ source, pick }: TangencyPick): Source {
  const point = integerPoint(pick);
  if (source.kind === "line") {
    const origin = integerPoint(source.start);
    const direction = minus(integerPoint(source.end), origin);
    const lengthSquared = norm(direction);
    if (!lengthSquared) throw new GeometryDomainError("Tangent circle needs a nonzero source line.");
    return { kind: "line", origin, direction, lengthSquared, pick: point };
  }
  if (source.kind === "circle" && Number.isFinite(source.radius) && source.radius > 0) {
    return { kind: "circle", origin: integerPoint(source.center), radius: lattice(source.radius), pick: point };
  }
  throw new GeometryDomainError("Tangent circle needs a standalone line or a circle with a positive radius.");
}

// Exact sign of a + b*sqrt(n), including repeated roots.
function radicalSign(a: bigint, b: bigint, n: bigint): number {
  if (!a || !b || sign(a) === sign(b)) return sign(a || b);
  return sign(a) * sign(square(a) - square(b) * n);
}

function ratio(numerator: Interval, divisor: bigint | Interval): Interval {
  if (typeof divisor === "bigint") return divide(numerator, divisor);
  if (divisor.lo <= 0n && divisor.hi >= 0n) throw new GeometryDomainError(tangentPrecision);
  const lo = divide(multiply(numerator, work), divisor.lo);
  const hi = divide(multiply(numerator, work), divisor.hi);
  return { lo: lo.lo < hi.lo ? lo.lo : hi.lo, hi: lo.hi > hi.hi ? lo.hi : hi.hi };
}

function intervalProduct(a: Interval, b: Interval): Interval {
  const lo = multiply(a, b.lo);
  const hi = multiply(a, b.hi);
  return divide({ lo: lo.lo < hi.lo ? lo.lo : hi.lo, hi: lo.hi > hi.hi ? lo.hi : hi.hi }, work);
}

function uniqueTangentWinner<T extends { score: Interval }>(scored: readonly T[]): T {
  const winner = scored.find(candidate => scored.every(other => other === candidate || candidate.score.hi < other.score.lo));
  if (!winner) throw new GeometryDomainError(tangentAmbiguous);
  return winner;
}

function tangentContact(source: Source, center: Center, branch?: Readonly<{ factor: bigint; divisor: bigint | Interval }>): Center {
  const x = add(center.x, scaled(-source.origin.x));
  const y = add(center.y, scaled(-source.origin.y));
  if (source.kind === "line") {
    const d = source.direction;
    const along = add(multiply(x, d.x), multiply(y, d.y));
    return centerFrom(source.origin, multiply(along, d.x), multiply(along, d.y), source.lengthSquared);
  }
  if (!branch) throw new Error("Missing circular tangency branch.");
  const { factor, divisor } = branch;
  return {
    x: add(scaled(source.origin.x), ratio(multiply(x, factor), divisor)),
    y: add(scaled(source.origin.y), ratio(multiply(y, factor), divisor)),
  };
}

function realizedValue(extent: Interval, budget: bigint): number {
  const value = roundLatticeRatio(extent.lo + extent.hi, 2n * work);
  const actual = lattice(value) * work;
  if (actual - extent.lo > budget * work || extent.hi - actual > budget * work) throw new GeometryDomainError(tangentPrecision);
  return value;
}

function realized(point: Center, budget: bigint): Point {
  return { x: realizedValue(point.x, budget), y: realizedValue(point.y, budget) };
}

function score(point: Center, pick: IntegerPoint): Interval {
  return add(squareBounds(add(point.x, scaled(-pick.x))), squareBounds(add(point.y, scaled(-pick.y))));
}

function tangentContactBudget(source: Source, radius: bigint): bigint {
  return (source.kind === "circle" && source.radius < radius ? source.radius : radius) >> 27n;
}

function shell(distanceSquared: bigint, target: bigint, tolerance: bigint, divisor = 1n): boolean {
  const low = target > tolerance ? target - tolerance : 0n;
  return distanceSquared <= square(target + tolerance) * divisor && distanceSquared >= square(low) * divisor;
}

function verifyTangentContact(source: Source, center: IntegerPoint, contact: IntegerPoint, radius: bigint,
  budget: bigint, branch?: TangentRoundBranch): boolean {
  const tolerance = 6n * budget;
  const contactArm = minus(contact, center);
  if (!shell(norm(contactArm), radius, tolerance)) return false;
  const arm = minus(center, source.origin);
  const rim = minus(contact, source.origin);
  if (source.kind === "line") {
    return shell(square(determinant(source.direction, arm)), radius, tolerance, source.lengthSquared) &&
      shell(square(determinant(source.direction, rim)), 0n, tolerance, source.lengthSquared) &&
      shell(square(dot(source.direction, contactArm)), 0n, tolerance, source.lengthSquared);
  }
  if (!branch) throw new Error("Missing circular tangency branch.");
  const offset = radius + branch.side * source.radius;
  const squaredLength = norm(arm);
  if (!offset || sign(offset) !== branch.offsetSign || !squaredLength) return false;
  const contactDirection = branch.side * BigInt(branch.offsetSign);
  return dot(arm, rim) * contactDirection > 0n &&
    shell(square(determinant(arm, rim)), 0n, tolerance, squaredLength) &&
    shell(norm(rim), source.radius, tolerance) && shell(squaredLength, offset > 0n ? offset : -offset, tolerance);
}

export {
  type Center, type IntegerPoint, type Interval, type Line, type Round, type Source, type TangentRoundBranch,
  work, square, norm, minus, determinant, dot, sign, integerPoint,
  exact, add, multiply, divide, squareBounds, root, scaled, scaledRoot, centerFrom,
  parseTangentPick, radicalSign, ratio, intervalProduct, tangentContact, realized,
  realizedValue, score, tangentContactBudget, uniqueTangentWinner, verifyTangentContact,
};
