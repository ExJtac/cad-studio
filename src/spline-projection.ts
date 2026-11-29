import { bernsteinProduct, bernsteinRow, integerGcd, splitBernstein } from "./bernstein.ts";
import { coordinateStep, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { exactSplineBezierPatch, sameExactBezierPoint, splineSpans, splitExactBezier, type ExactBezierPole, type Spline, type SplineSpan } from "./spline.ts";

export type SplineStation = Readonly<{
  parameter: number;
  point: Point;
  span: SplineSpan;
  side: "left" | "right" | "interior";
}>;

type Fraction = Readonly<{ n: bigint; d: bigint }>;
type Bounds = Readonly<{ lower: Fraction; upper: Fraction }>;
type Patch = readonly ExactBezierPole[];
type SpanFrame = Readonly<{ span: SplineSpan; patch: Patch; index: number }>;
type ExactCandidate = Bounds & Readonly<{ kind: "point" | "flat"; frame: SpanFrame; part: bigint; depth: number; pole: ExactBezierPole }>;
type RootCandidate = Bounds & Readonly<{
  kind: "root"; frame: SpanFrame; part: bigint; depth: number;
  patch: Patch; polynomial: readonly bigint[]; variation: number; squarefreeChecked: boolean;
}>;
type Candidate = ExactCandidate | RootCandidate;

const ambiguous = "Break has multiple equally near spline stations. Pick nearer the intended branch.";
const precision = "The nearest spline station cannot be distinguished at available precision. Pick nearer a distinct location or move the drawing nearer the origin.";
const resource = "Break could not finish certifying the nearest spline station within its search budget. Pick nearer the intended portion of the curve.";
const budget = 131072;
const maxDepth = 128;
const absolute = (n: bigint) => n < 0n ? -n : n;
const compare = (a: Fraction, b: Fraction): bigint => a.n * b.d - b.n * a.d;
const square = (f: Fraction): Fraction => ({ n: f.n * f.n, d: f.d * f.d });
const plus = (a: Fraction, b: Fraction): Fraction => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });

function derivative(values: readonly bigint[]): readonly bigint[] {
  // All derivative products share the degree factors supplied by the caller.
  return values.slice(1).map((value, i) => value - values[i]);
}

function stationaryPolynomial(patch: Patch, x: bigint, y: bigint): readonly bigint[] {
  const wx = patch.map(pole => pole.x - x * pole.w);
  const wy = patch.map(pole => pole.y - y * pole.w);
  const weight = patch.map(pole => pole.w);
  const sx = bernsteinProduct(wx, wx);
  const sy = bernsteinProduct(wy, wy);
  const squared = sx.map((value, i) => value + sy[i]);
  // D = squared / W². The positive denominator and common factor 2p
  // do not affect roots of D'. Both Bernstein products have degree 3p−1.
  const first = bernsteinProduct(derivative(squared), weight);
  const second = bernsteinProduct(squared, derivative(weight));
  const result = first.map((value, i) => value - second[i]);
  const divisor = result.reduce((g, value) => g === 1n ? g : integerGcd(g, value), 0n);
  return divisor > 1n ? result.map(value => value / divisor) : result;
}

function variations(values: readonly bigint[]): number {
  let count = 0;
  let prior = 0n;
  for (const value of values) {
    if (!value) continue;
    if ((prior < 0n && value > 0n) || (prior > 0n && value < 0n)) count++;
    prior = value;
  }
  return count;
}

function componentBounds(patch: Patch, axis: "x" | "y", origin = 0n): readonly [Fraction, Fraction] {
  let min: Fraction = { n: patch[0][axis] - origin * patch[0].w, d: patch[0].w };
  let max = min;
  for (const pole of patch.slice(1)) {
    const value = { n: pole[axis] - origin * pole.w, d: pole.w };
    if (compare(value, min) < 0n) min = value;
    if (compare(value, max) > 0n) max = value;
  }
  return [min, max];
}

function distanceBounds(patch: Patch, x: bigint, y: bigint): Bounds {
  const [minX, maxX] = componentBounds(patch, "x", x);
  const [minY, maxY] = componentBounds(patch, "y", y);
  const minimum = (min: Fraction, max: Fraction): Fraction =>
    min.n > 0n ? square(min) : max.n < 0n ? square(max) : { n: 0n, d: 1n };
  const maximum = (min: Fraction, max: Fraction): Fraction => {
    const a = square(min);
    const b = square(max);
    return compare(a, b) >= 0n ? a : b;
  };
  return { lower: plus(minimum(minX, maxX), minimum(minY, maxY)), upper: plus(maximum(minX, maxX), maximum(minY, maxY)) };
}

function exactDistance(pole: ExactBezierPole, x: bigint, y: bigint): Fraction {
  const dx = pole.x - x * pole.w;
  const dy = pole.y - y * pole.w;
  return { n: dx * dx + dy * dy, d: pole.w * pole.w };
}

function originalParameter(frame: SpanFrame, part: bigint, depth: number): Fraction {
  const d = 1n << BigInt(depth);
  const a = lattice(frame.span.start);
  const b = lattice(frame.span.end);
  return { n: a * d + (b - a) * part, d };
}



function evaluatePole(patch: Patch, n: bigint, d: bigint): ExactBezierPole {
  if (!n) return patch[0];
  if (n === d) return patch.at(-1)!;
  const lo = d - n;
  let row = patch;
  while (row.length > 1) row = row.slice(1).map(({ x, y, w }, i) => ({
    x: lo * row[i].x + n * x, y: lo * row[i].y + n * y, w: lo * row[i].w + n * w,
  }));
  return row[0];
}

function roundedPole(pole: ExactBezierPole): Point {
  return { x: roundLatticeRatio(pole.x, pole.w), y: roundLatticeRatio(pole.y, pole.w) };
}

const parameterWitness = new WeakMap<SplineStation, readonly [Fraction, Fraction]>();

function witnessedStation(station: SplineStation, left: Fraction, right = left): SplineStation {
  parameterWitness.set(station, [left, right]);
  return station;
}

/** Distinguish two proven source locations that binary64 maps to the same cut. */
export function distinctSplineStations(a: SplineStation, b: SplineStation): boolean {
  const first = parameterWitness.get(a);
  const second = parameterWitness.get(b);
  return Boolean(first && second && (compare(first[1], second[0]) < 0n || compare(second[1], first[0]) < 0n));
}

function rootStation(candidate: RootCandidate): SplineStation | undefined {
  if (candidate.variation !== 1) return;
  const left = originalParameter(candidate.frame, candidate.part, candidate.depth);
  const right = originalParameter(candidate.frame, candidate.part + 1n, candidate.depth);
  const parameter = roundLatticeRatio(left.n, left.d);
  if (parameter !== roundLatticeRatio(right.n, right.d)) return;
  // Carry a bracket narrower than the native parameter cell, so a pair
  // of independently projected cuts can detect a lost gap in that cell.
  if ((compare(right, left) << 4n) > lattice(coordinateStep(parameter)) * left.d * right.d) return;
  const { span, patch } = candidate.frame;
  if (!(parameter > span.start && parameter < span.end)) throw new GeometryDomainError(precision);
  const a = lattice(span.start);
  const realized = evaluatePole(patch, lattice(parameter) - a, lattice(span.end) - a);
  for (const axis of ["x", "y"] as const) {
    const [min, max] = componentBounds(candidate.patch, axis);
    const [spanMin, spanMax] = componentBounds(patch, axis);
    const range = { n: compare(spanMax, spanMin), d: spanMax.d * spanMin.d };
    const value = { n: realized[axis], d: realized.w };
    // The rounding check is local to this source span and never enters the
    // exact candidate distance comparison deciding which branch is nearest.
    if ([min, max].some(bound => (absolute(compare(bound, value)) << 26n) * range.d > range.n * bound.d * value.d)) {
      return;
    }
  }
  return witnessedStation({ span, parameter, side: "interior", point: roundedPole(realized) }, left, right);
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

function squarefreeBernstein(values: readonly bigint[]): readonly bigint[] {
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
  const degree = quotient.length - 1;
  const row = bernsteinRow(degree);
  const common = row.reduce((lcm, value) => lcm / integerGcd(lcm, value) * value, 1n);
  return row.map((_, k) => bernsteinRow(k).reduce((sum, coefficient, i) =>
    sum + coefficient * quotient[i] * (common / row[i]), 0n));
}

function exactInteriorStation(candidate: Pick<ExactCandidate, "frame" | "part" | "depth">, pole: ExactBezierPole): SplineStation | undefined {
  const original = originalParameter(candidate.frame, candidate.part, candidate.depth);
  const parameter = roundLatticeRatio(original.n, original.d);
  const { span, patch } = candidate.frame;
  if (!(parameter > span.start && parameter < span.end)) return;
  const a = lattice(span.start);
  const actual = evaluatePole(patch, lattice(parameter) - a, lattice(span.end) - a);
  for (const axis of ["x", "y"] as const) {
    const [min, max] = componentBounds(patch, axis);
    if ((absolute(actual[axis] * pole.w - pole[axis] * actual.w) << 26n) * max.d * min.d >
        compare(max, min) * actual.w * pole.w) return;
  }
  return witnessedStation({ span, parameter, side: "interior", point: roundedPole(actual) }, original);
}

/** Globally nearest source station, using exact Bernstein root and distance enclosures. */
function findNearestSplineStation(spline: Spline, pick: Point): SplineStation {
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new GeometryDomainError("Enter a finite spline break point.");
  const x = lattice(pick.x);
  const y = lattice(pick.y);
  const spans = splineSpans(spline);
  let queue: Candidate[] = [];
  const pointCandidate = (frame: SpanFrame, part: bigint, depth: number, pole: ExactBezierPole, kind: ExactCandidate["kind"] = "point") => {
    const distance = exactDistance(pole, x, y);
    return { kind, frame, part, depth, pole, lower: distance, upper: distance } satisfies ExactCandidate;
  };
  const rootCandidate = (frame: SpanFrame, part: bigint, depth: number, patch: Patch, polynomial: readonly bigint[], squarefreeChecked = false): RootCandidate | undefined => {
    const variation = variations(polynomial);
    return variation ? { kind: "root", frame, part, depth, patch, polynomial, variation, squarefreeChecked, ...distanceBounds(patch, x, y) } : undefined;
  };
  let first: ExactCandidate | undefined;
  let previous: ExactCandidate | undefined;
  for (const [index, span] of spans.entries()) {
    const patch = exactSplineBezierPatch(spline, span);
    const frame = { span, patch, index };
    const start = pointCandidate(frame, 0n, 0, patch[0]);
    const end = pointCandidate(frame, 1n, 0, patch.at(-1)!);
    if (previous && sameExactBezierPoint(previous.pole, start.pole)) queue.pop();
    queue.push(start);
    first ??= start;
    const polynomial = stationaryPolynomial(patch, x, y);
    if (polynomial.every(value => value === 0n)) queue.push(pointCandidate(frame, 0n, 0, patch[0], "flat"));
    else {
      const root = rootCandidate(frame, 0n, 0, patch, polynomial);
      if (root) queue.push(root);
    }
    queue.push(end);
    previous = end;
  }
  if (spline.form !== "open" && first && previous && sameExactBezierPoint(first.pole, previous.pole)) queue.pop();

  let branches = 0;
  while (queue.length) {
    const bound = queue.reduce((upper, entry) => compare(entry.upper, upper) < 0n ? entry.upper : upper, queue[0].upper);
    queue = queue.filter(entry => compare(entry.lower, bound) <= 0n);
    if (queue.length === 1 && queue[0].kind !== "root") {
      const chosen = queue[0];
      if (chosen.kind === "flat") throw new GeometryDomainError(ambiguous);
      const { n, d } = originalParameter(chosen.frame, chosen.part, chosen.depth);
      const parameter = roundLatticeRatio(n, d);
      const { span, patch } = chosen.frame;
      const first = lattice(span.start);
      const last = lattice(span.end);
      if (chosen.depth) {
        const station = exactInteriorStation(chosen, chosen.pole);
        if (!station) throw new GeometryDomainError(precision);
        return station;
      }
      const pole = evaluatePole(patch, lattice(parameter) - first, last - first);
      return witnessedStation({ parameter, span, point: roundedPole(pole),
        side: parameter === span.start ? "right" : parameter === span.end ? "left" : "interior" }, { n, d });
    }
    if (queue.every(entry => entry.kind !== "root")) throw new GeometryDomainError(ambiguous);
    if (queue.length === 1 && queue[0].kind === "root") {
      const station = rootStation(queue[0]);
      if (station) return station;
    }
    queue = queue.flatMap(entry => {
      if (entry.kind !== "root") return [entry];
      if (!entry.squarefreeChecked && entry.depth >= 24 && entry.variation > 1 && queue.length === 1) {
        const simplified = rootCandidate(entry.frame, entry.part, entry.depth, entry.patch, squarefreeBernstein(entry.polynomial), true);
        return simplified ? [simplified] : [];
      }
      if (entry.depth >= maxDepth) throw new GeometryDomainError(queue.length > 1 ? ambiguous : precision);
      if (++branches > budget) throw new GeometryDomainError(resource);
      const [left, right] = splitExactBezier(entry.patch);
      const [lp, rp] = splitBernstein(entry.polynomial, (a, b) => a + b, (value, bits) => value << bits);
      const depth = entry.depth + 1;
      const part = entry.part * 2n;
      const result: Candidate[] = [];
      const a = rootCandidate(entry.frame, part, depth, left, lp, entry.squarefreeChecked);
      const b = rootCandidate(entry.frame, part + 1n, depth, right, rp, entry.squarefreeChecked);
      if (a) result.push(a);
      if (b) result.push(b);
      if (lp.at(-1) === 0n) result.push(pointCandidate(entry.frame, part + 1n, depth, left.at(-1)!));
      return result;
    });
  }
  throw new GeometryDomainError(precision);
}

// The pointer's successful first projection may be reused by Apply on the
// same immutable native entity. A new entity has no cached source facts.
const lastProjection = new WeakMap<Spline, Readonly<{ pick: Point; station: SplineStation }>>();

export function nearestSplineStation(spline: Spline, pick: Point): SplineStation {
  if (!Object.isFrozen(spline)) return findNearestSplineStation(spline, pick);
  const previous = lastProjection.get(spline);
  if (previous && previous.pick.x === pick.x && previous.pick.y === pick.y) return previous.station;
  const station = findNearestSplineStation(spline, pick);
  lastProjection.set(spline, { pick: { ...pick }, station });
  return station;
}
