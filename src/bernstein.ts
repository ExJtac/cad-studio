import { coordinateStep, lattice, roundLatticeRatio } from "./analytic.ts";
const rows: bigint[][] = [[1n]];

export function bernsteinRow(degree: number): readonly bigint[] {
  while (rows.length <= degree) {
    const n = rows.length;
    const prior = rows[n - 1];
    rows.push(Array.from({ length: n + 1 }, (_, i) => (prior[i - 1] ?? 0n) + (prior[i] ?? 0n)));
  }
  return rows[degree];
}

export function integerGcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

const productScales: bigint[] = [];

/** Bernstein multiplication with a common positive integer scale for the output degree. */
export function bernsteinProduct(a: readonly bigint[], b: readonly bigint[]): readonly bigint[] {
  const p = a.length - 1;
  const q = b.length - 1;
  const left = bernsteinRow(p);
  const right = bernsteinRow(q);
  const row = bernsteinRow(p + q);
  const scale = productScales[p + q] ??= row.reduce((lcm, value) => lcm / integerGcd(lcm, value) * value, 1n);
  return row.map((coefficient, k) => {
    let value = 0n;
    for (let i = Math.max(0, k - q); i <= Math.min(p, k); i++) value += left[i] * right[k - i] * a[i] * b[k - i];
    return value * (scale / coefficient);
  });
}

/** Exact midpoint Bernstein subdivision; both outputs share a scale of 2^degree. */
export function splitBernstein<T>(controls: readonly T[], add: (a: T, b: T) => T,
    shift: (value: T, bits: bigint) => T): readonly [readonly T[], readonly T[]] {
  const left: T[] = [];
  const right: T[] = [];
  let row = controls;
  for (let i = controls.length - 1; i >= 0; i--) {
    left.push(shift(row[0], BigInt(i)));
    right.push(shift(row.at(-1)!, BigInt(i)));
    if (i) row = row.slice(1).map((value, j) => add(row[j], value));
  }
  return [left, right.reverse()];
}

export function bernsteinVariations(values: readonly bigint[]): number {
  let count = 0;
  let prior = 0n;
  for (const value of values) {
    if (!value) continue;
    if ((prior < 0n && value > 0n) || (prior > 0n && value < 0n)) count++;
    prior = value;
  }
  return count;
}

function powerCoefficients(bernstein: readonly bigint[]): readonly bigint[] {
  const degree = bernstein.length - 1;
  const coefficients = bernsteinRow(degree);
  return bernstein.map((_, k) => bernsteinRow(k).reduce((sum, factor, i) =>
    sum + ((k - i) % 2 ? -1n : 1n) * factor * bernstein[i], 0n) * coefficients[k]);
}

function primitivePower(values: bigint[]): bigint[] {
  while (values.length && values.at(-1) === 0n) values.pop();
  const divisor = values.reduce((g, value) => g === 1n ? g : integerGcd(g, value), 0n);
  return divisor > 1n ? values.map(value => value / divisor) : values;
}

function powerRemainder(numerator: bigint[], denominator: bigint[]): bigint[] {
  let remainder = numerator;
  const leading = denominator.at(-1)!;
  while (remainder.length >= denominator.length) {
    const shift = remainder.length - denominator.length;
    const last = remainder.at(-1)!;
    remainder = primitivePower(remainder.map((value, i) =>
      value * leading - last * (denominator[i - shift] ?? 0n)));
  }
  return remainder;
}

function powerToBernstein(polynomial: readonly bigint[]): readonly bigint[] {
  const degree = polynomial.length - 1;
  const row = bernsteinRow(degree);
  const common = row.reduce((lcm, value) => lcm / integerGcd(lcm, value) * value, 1n);
  return row.map((_, k) => bernsteinRow(k).reduce((sum, coefficient, i) =>
    sum + coefficient * polynomial[i] * (common / row[i]), 0n));
}

function powerValue(polynomial: readonly bigint[], { n, d }: Fraction): bigint {
  let value = polynomial.at(-1)!;
  let scale = d;
  for (let i = polynomial.length - 2; i >= 0; i--) {
    value = value * n + scale * polynomial[i];
    scale *= d;
  }
  return value;
}

/** Caller has isolated one open root of each polynomial in the requested interval. */
export function commonBernsteinRoot(a: readonly bigint[], b: readonly bigint[], lower: Fraction, upper: Fraction): boolean {
  let p = primitivePower([...powerCoefficients(a)]);
  let q = primitivePower([...powerCoefficients(b)]);
  while (q.length > 1) [p, q] = [q, powerRemainder(p, q)];
  if (q.length || p.length <= 1) return false;
  if (compareFraction(lower, upper) === 0n) return powerValue(p, lower) === 0n;
  const distinctRoots = powerCoefficients(squarefreeBernstein(powerToBernstein(p)));
  const lo = powerValue(distinctRoots, lower);
  const hi = powerValue(distinctRoots, upper);
  return lo * hi < 0n;
}

export function squarefreeBernstein(values: readonly bigint[]): readonly bigint[] {
  const polynomial = primitivePower([...powerCoefficients(values)]);
  let a = polynomial;
  let b = primitivePower(polynomial.slice(1).map((value, i) => value * BigInt(i + 1)));
  while (b.length > 1) [a, b] = [b, powerRemainder(a, b)];
  if (b.length || a.length <= 1) return values;
  // The primitive polynomial gcd divides exactly over Q. Pseudo-division
  // keeps a common quotient scale without rounding any root.
  let remainder = polynomial;
  let quotient = Array<bigint>(polynomial.length - a.length + 1).fill(0n);
  const lead = a.at(-1)!;
  while (remainder.length >= a.length) {
    const shift = remainder.length - a.length;
    const last = remainder.at(-1)!;
    quotient = quotient.map((value, i) => value * lead + (i === shift ? last : 0n));
    remainder = remainder.map((value, i) => value * lead - last * (a[i - shift] ?? 0n));
    while (remainder.length && remainder.at(-1) === 0n) remainder.pop();
  }
  return powerToBernstein(quotient);
}


export type Fraction = Readonly<{ n: bigint; d: bigint }>;
export type DistanceBounds = Readonly<{ lower: Fraction; upper: Fraction }>;
export type ExactBezierPole = Readonly<{ x: bigint; y: bigint; w: bigint }>;

export function sameExactBezierPoint(a: ExactBezierPole, b: ExactBezierPole): boolean {
  return a.x * b.w === b.x * a.w && a.y * b.w === b.y * a.w;
}

export function splitExactBezier(patch: readonly ExactBezierPole[]): readonly [readonly ExactBezierPole[], readonly ExactBezierPole[]] {
  return splitBernstein(patch,
    (a, b) => ({ x: a.x + b.x, y: a.y + b.y, w: a.w + b.w }),
    ({ x, y, w }, bits) => ({ x: x << bits, y: y << bits, w: w << bits }));
}

type Patch = readonly ExactBezierPole[];
export const compareFraction = (a: Fraction, b: Fraction): bigint => a.n * b.d - b.n * a.d;
const square = (f: Fraction): Fraction => ({ n: f.n * f.n, d: f.d * f.d });
export const fractionSum = (a: Fraction, b: Fraction): Fraction => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });

export function componentBounds(patch: Patch, axis: "x" | "y", origin = 0n): readonly [Fraction, Fraction] {
  let min: Fraction = { n: patch[0][axis] - origin * patch[0].w, d: patch[0].w };
  let max = min;
  for (const pole of patch.slice(1)) {
    const value = { n: pole[axis] - origin * pole.w, d: pole.w };
    if (compareFraction(value, min) < 0n) min = value;
    if (compareFraction(value, max) > 0n) max = value;
  }
  return [min, max];
}

export function distanceBounds(patch: Patch, x: bigint, y: bigint): DistanceBounds {
  const [minX, maxX] = componentBounds(patch, "x", x);
  const [minY, maxY] = componentBounds(patch, "y", y);
  const minimum = (min: Fraction, max: Fraction): Fraction =>
    min.n > 0n ? square(min) : max.n < 0n ? square(max) : { n: 0n, d: 1n };
  const maximum = (min: Fraction, max: Fraction): Fraction => {
    const a = square(min);
    const b = square(max);
    return compareFraction(a, b) >= 0n ? a : b;
  };
  return { lower: fractionSum(minimum(minX, maxX), minimum(minY, maxY)), upper: fractionSum(maximum(minX, maxX), maximum(minY, maxY)) };
}

export function exactDistance(pole: ExactBezierPole, x: bigint, y: bigint): Fraction {
  const dx = pole.x - x * pole.w;
  const dy = pole.y - y * pole.w;
  return { n: dx * dx + dy * dy, d: pole.w * pole.w };
}


function minimumComponent(patch: Patch, axis: "x" | "y", origin: bigint): Fraction {
  const [min, max] = componentBounds(patch, axis, origin);
  return min.n > 0n ? min : max.n < 0n ? { n: -max.n, d: max.d } : { n: 0n, d: 1n };
}

function cutFidelity(realized: ExactBezierPole, witness: Patch, scale: (axis: "x" | "y") => Fraction): boolean {
  return (["x", "y"] as const).every(axis => {
    const bounds = componentBounds(witness, axis);
    const value = { n: realized[axis], d: realized.w };
    const cell = { n: 4n * lattice(coordinateStep(roundLatticeRatio(value.n, value.d))), d: 1n };
    const local = scale(axis);
    const allowed = fractionSum(cell, { n: local.n, d: local.d << 26n });
    return bounds.every(bound => {
      const delta = compareFraction(bound, value);
      return (delta < 0n ? -delta : delta) * allowed.d <= allowed.n * bound.d * value.d;
    });
  });
}

export function rationalCutFidelity(realized: ExactBezierPole, witness: Patch, x: bigint, y: bigint): boolean {
  // Off-curve projection uses its local normal displacement for rounding,
  // independent of the overall model scale.
  const xArm = minimumComponent(witness, "x", x);
  const yArm = minimumComponent(witness, "y", y);
  const local = compareFraction(xArm, yArm) > 0n ? xArm : yArm;
  return cutFidelity(realized, witness, () => local);
}

export function rationalContactFidelity(
  realized: ExactBezierPole, witness: Patch, center: Readonly<{ x: bigint; y: bigint }>,
): boolean {
  // Curve parameters introduce a second coordinate rounding. Keep its
  // allowance per axis so the large axis cannot erase a nearby small cut.
  return cutFidelity(realized, witness, axis => {
    const local = minimumComponent(witness, axis, center[axis]);
    const world = minimumComponent(witness, axis, 0n);
    return compareFraction(local, world) <= 0n ? local : world;
  });
}

export type BernsteinRootCell = Readonly<{
  part: bigint; depth: number; polynomial: readonly bigint[]; patch: Patch;
}>;

export function bernsteinCellBounds(part: bigint, depth: number): readonly [Fraction, Fraction] {
  const d = 1n << BigInt(depth);
  return [{ n: part, d }, { n: part + 1n, d }];
}

/** Keeps the exact control enclosure and polynomial on the same dyadic interval. */
export function splitBernsteinRootCell(cell: BernsteinRootCell): readonly [BernsteinRootCell, BernsteinRootCell] {
  const [left, right] = splitExactBezier(cell.patch);
  const [lp, rp] = splitBernstein(cell.polynomial, (a, b) => a + b, (value, bits) => value << bits);
  const depth = cell.depth + 1;
  const part = cell.part * 2n;
  return [{ part, depth, polynomial: lp, patch: left }, { part: part + 1n, depth, polynomial: rp, patch: right }];
}

export function exactBezierPointAt(patch: Patch, n: bigint, d: bigint): ExactBezierPole {
  if (!n) return patch[0];
  if (n === d) return patch.at(-1)!;
  const lo = d - n;
  let row = patch;
  while (row.length > 1) row = row.slice(1).map(({ x, y, w }, i) => ({
    x: lo * row[i].x + n * x, y: lo * row[i].y + n * y, w: lo * row[i].w + n * w,
  }));
  return row[0];
}
