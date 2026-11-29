import { integerGcd, splitBernstein } from "./bernstein.ts";
import { GeometryDomainError, coordinateStep, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";

export type SplineForm = "open" | "closed" | "periodic";
export type FitParameterization = "chord" | "centripetal" | "uniform";
export type SplineFit = Readonly<{
  points: readonly Point[];
  parameterization: FitParameterization;
  tolerance: number;
  startTangent?: Point;
  endTangent?: Point;
  seamTangent?: Point;
  kinks?: readonly number[];
  sites?: readonly number[];
}>;
export type SplineExchange = Readonly<{
  fitPoints: readonly Point[];
  normalZ?: -1 | 1;
  fitTolerance?: number;
  knotTolerance?: number;
  controlTolerance?: number;
  startTangent?: Point;
  endTangent?: Point;
}>;
export type Spline = Readonly<{
  kind: "spline";
  form: SplineForm;
  degree: number;
  controlPoints: readonly Point[];
  knots: readonly number[];
  weights: readonly number[];
  fit?: SplineFit;
  exchange?: SplineExchange;
}>;
export type SplineSpan = Readonly<{ index: number; start: number; end: number; breakBefore: boolean }>;

const unit = lattice(1);
const precision = "This spline cannot be represented at the available coordinate precision.";
const finitePoint = (point: Point) => Number.isFinite(point.x) && Number.isFinite(point.y);
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const mod = (a: number, b: number) => ((a % b) + b) % b;

// A signed significand and a separate exponent keep a common rescaling of
// the weights from overflowing homogeneous point coordinates.
type Scaled = Readonly<{ significand: number; exponent: number }>;
type HomogeneousPoint = Readonly<{ x: Scaled; y: Scaled; weight: Scaled }>;
const zero: Scaled = { significand: 0, exponent: 0 };
function scaled(value: number, exponent = 0): Scaled {
  if (value === 0) return zero;
  const shift = Math.min(1023, Math.floor(Math.log2(Math.abs(value))));
  return { significand: value / 2 ** shift, exponent: exponent + shift };
}
function scaledRatio(numerator: bigint, denominator: bigint): Scaled {
  if (numerator === 0n) return zero;
  const exponent = numerator.toString(2).length - denominator.toString(2).length;
  const significand = exponent < 0
    ? roundLatticeRatio((numerator << BigInt(-exponent)) * unit, denominator)
    : roundLatticeRatio(numerator * unit, denominator << BigInt(exponent));
  return { significand, exponent };
}
function scaledProduct(a: Scaled, b: Scaled): Scaled {
  return scaled(a.significand * b.significand, a.exponent + b.exponent);
}
function scaledSum(a: Scaled, b: Scaled): Scaled {
  if (a.significand === 0) return b;
  if (b.significand === 0) return a;
  if (a.exponent < b.exponent) [a, b] = [b, a];
  return scaled(a.significand + b.significand * 2 ** (b.exponent - a.exponent), a.exponent);
}
function ratioScaled(numerator: Scaled, denominator: Scaled): Scaled {
  return scaled(numerator.significand / denominator.significand, numerator.exponent - denominator.exponent);
}
function scaledQuotient(numerator: Scaled, denominator: Scaled): number {
  if (numerator.significand === 0) return 0;
  const { significand, exponent } = ratioScaled(numerator, denominator);
  const result = exponent < -1022
    ? significand * 2 ** (exponent + 1022) * 2 ** -1022
    : significand * 2 ** exponent;
  if (!Number.isFinite(result)) throw new GeometryDomainError(precision);
  return result || 0;
}

function homogeneous(point: Point, weight: number, origin?: Point): HomogeneousPoint {
  const mass = scaled(weight);
  const component = (axis: keyof Point) => scaledProduct(origin
    ? scaledSum(scaled(point[axis]), scaled(-origin[axis])) : scaled(point[axis]), mass);
  return { x: component("x"), y: component("y"), weight: mass };
}
type BlendWeights = "first" | "last" | Readonly<{ alpha: Scaled; beta: Scaled }>;
function blendWeights(numerator: bigint, denominator: bigint): BlendWeights {
  if (numerator === 0n) return "first";
  if (numerator === denominator) return "last";
  return { alpha: scaledRatio(numerator, denominator), beta: scaledRatio(denominator - numerator, denominator) };
}
function blend(a: HomogeneousPoint, b: HomogeneousPoint, weights: BlendWeights): HomogeneousPoint {
  if (weights === "first") return a;
  if (weights === "last") return b;
  const { alpha, beta } = weights;
  const coordinate = (key: keyof HomogeneousPoint) =>
    scaledSum(scaledProduct(a[key], beta), scaledProduct(b[key], alpha));
  return { x: coordinate("x"), y: coordinate("y"), weight: coordinate("weight") };
}
const midpointWeights = blendWeights(1n, 2n);

function cartesian(point: HomogeneousPoint): Point {
  return { x: scaledQuotient(point.x, point.weight), y: scaledQuotient(point.y, point.weight) };
}

export function splineKnotUnits(spline: Spline, index: number): bigint {
  if (spline.form !== "periodic") return lattice(spline.knots[index]);
  const count = spline.controlPoints.length;
  const logical = index - spline.degree;
  const [start, end] = splineDomain(spline);
  const period = lattice(end) - lattice(start);
  return lattice(spline.knots[mod(logical, count)]) + BigInt(Math.floor(logical / count)) * period;
}

export function splineDomain(spline: Spline): readonly [number, number] {
  return spline.form === "periodic" ? [spline.knots[0], spline.knots.at(-1)!]
    : [spline.knots[spline.degree], spline.knots[spline.controlPoints.length]];
}

export function splineSpans(spline: Spline): readonly SplineSpan[] {
  const { degree, knots, controlPoints } = spline;
  const offset = spline.form === "periodic" ? 0 : degree;
  const result: SplineSpan[] = [];
  let skipped = 0;
  for (let i = offset; i < controlPoints.length; i++) {
    if (knots[i] === knots[i + 1]) {
      skipped++;
      continue;
    }
    result.push({
      index: i - offset + degree, start: knots[i], end: knots[i + 1],
      breakBefore: result.length !== 0 && skipped >= degree,
    });
    skipped = 0;
  }
  return result;
}

// Span search follows the right-hand half-open convention, except that
// the domain end evaluates the last nonempty interval from the left.
function splineSpanIndex(spline: Spline, parameter: number, side?: "left" | "right"): number {
  const [first, last] = splineDomain(spline);
  if (!Number.isFinite(parameter) || parameter < first || parameter > last) {
    throw new GeometryDomainError("Spline parameter is outside the knot domain.");
  }
  const offset = spline.form === "periodic" ? 0 : spline.degree;
  let lo = offset;
  let hi = spline.controlPoints.length;
  if (parameter === last) {
    while (spline.knots[hi - 1] === last) hi--;
    return hi - 1 - offset + spline.degree;
  }
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (spline.knots[mid] < parameter || (spline.knots[mid] === parameter && (side !== "left" || parameter === first))) lo = mid;
    else hi = mid;
  }
  return lo - offset + spline.degree;
}

function spanPoles(spline: Spline, span: number) {
  const { degree, controlPoints, weights } = spline;
  const count = controlPoints.length;
  const poles = Array.from({ length: degree + 1 }, (_, j) => {
    const index = (span - degree + j) % count;
    return { point: controlPoints[index], weight: weights[index] };
  });
  const knots = Array.from({ length: 2 * degree }, (_, j) => splineKnotUnits(spline, span - degree + 1 + j));
  return { poles, knots };
}

function spanData(spline: Spline, span: number, origin?: Point) {
  const { poles, knots } = spanPoles(spline, span);
  return { controls: poles.map(({ point, weight }) => homogeneous(point, weight, origin)), knots };
}

function spanBlendRow<T>(degree: number, level: number, knots: readonly bigint[], u: bigint,
    weights: (numerator: bigint, denominator: bigint) => T): readonly T[] {
  return Array.from({ length: degree - level + 1 }, (_, i) => {
    const j = degree - i;
    return weights(u - knots[j - 1], knots[j + degree - level] - knots[j - 1]);
  });
}

function spanRow(degree: number, level: number, knots: readonly bigint[], u: bigint): readonly BlendWeights[] {
  return spanBlendRow(degree, level, knots, u, blendWeights);
}

// The active homogeneous de Boor recurrence is adapted from
// b-spline 2.0.2 (Thibaut Séguy, MIT). See THIRD_PARTY_NOTICES.md.
function spanBlossom<T, R>(data: { controls: readonly T[] },
    row: (level: number) => readonly R[], combine: (a: T, b: T, weights: R) => T): T {
  const work = data.controls.slice();
  const degree = work.length - 1;
  for (let level = 1; level <= degree; level++) {
    const weights = row(level);
    for (let j = degree; j >= level; j--) work[j] = combine(work[j - 1], work[j], weights[degree - j]);
  }
  return work[degree];
}

function evaluateSpan(spline: Spline, span: number, parameter: bigint): Point {
  const data = spanData(spline, span);
  return cartesian(spanBlossom(data, level => spanRow(spline.degree, level, data.knots, parameter), blend));
}

export type SplineSide = "left" | "right";
function sampleParameter(spline: Spline, parameter: number, side?: SplineSide): number {
  if (spline.form !== "periodic" || !side) return parameter;
  const [start, end] = splineDomain(spline);
  if (parameter === start && side === "left") return end;
  if (parameter === end && side === "right") return start;
  return parameter;
}

export function splinePoint(spline: Spline, parameter: number, side?: SplineSide): Point {
  const sample = sampleParameter(spline, parameter, side);
  return evaluateSpan(spline, splineSpanIndex(spline, sample, side), lattice(sample));
}

function knotsForControl(count: number, degree: number, form: SplineForm): readonly number[] {
  if (form === "periodic") return Array.from({ length: count + 1 }, (_, i) => i);
  return Array.from({ length: count + degree + 1 }, (_, i) => Math.min(1, Math.max(0, (i - degree) / (count - degree))));
}

export function checkSplineControl(spline: Spline): void {
  const { form, degree, controlPoints, knots, weights } = spline;
  const count = controlPoints.length;
  if (!Number.isInteger(degree) || degree < 1 || degree > 25) throw new GeometryDomainError("Spline degree must be an integer from 1 to 25.");
  if (form !== "open" && form !== "closed" && form !== "periodic") throw new GeometryDomainError("Choose an open, closed or periodic spline.");
  if (count < (form === "periodic" ? 2 : degree + 1)) throw new GeometryDomainError("The spline has too few control points for its form and degree.");
  if (!controlPoints.every(finitePoint) || controlPoints.every(point => samePoint(point, controlPoints[0]))) {
    throw new GeometryDomainError("Spline control points must be finite and define a nonconstant control frame.");
  }
  if (weights.length !== count || weights.some(weight => !Number.isFinite(weight) || weight <= 0)) {
    throw new GeometryDomainError("Provide one finite, positive spline weight for each control point.");
  }
  if (knots.length !== count + (form === "periodic" ? 1 : degree + 1) ||
      knots.some((knot, i) => !Number.isFinite(knot) || (i > 0 && knot < knots[i - 1]))) {
    throw new GeometryDomainError("Provide the spline's required knot count in finite, nondecreasing order.");
  }
  const [first, last] = splineDomain(spline);
  if (!(first < last)) throw new GeometryDomainError("The spline knot domain must have positive length.");
  let multiplicity = 1;
  for (let i = 1; i < knots.length; i++) {
    multiplicity = knots[i] === knots[i - 1] ? multiplicity + 1 : 1;
    if (multiplicity > degree + 1) throw new GeometryDomainError("A spline knot repeats more than its order allows.");
  }
  if (form === "periodic") {
    let trailing = knots.length - 2;
    while (trailing >= 0 && knots[trailing] === last) trailing--;
    let leading = 1;
    while (knots[leading] === first) leading++;
    if (leading + knots.length - trailing - 2 > degree) {
      throw new GeometryDomainError("The periodic spline knot seam must be continuous.");
    }
  } else if (form === "closed") {
    const start = splinePoint(spline, first);
    const end = splinePoint(spline, last);
    if (!(["x", "y"] as const).every(axis =>
      Math.abs(start[axis] - end[axis]) <= Math.max(coordinateStep(start[axis]), coordinateStep(end[axis])))) {
      throw new GeometryDomainError("A closed spline must meet at its endpoints.");
    }
  }
}

export function createControlSpline(controlPoints: readonly Point[], degree: number, options: Readonly<{
  form?: SplineForm; knots?: readonly number[]; weights?: readonly number[];
}> = {}): Spline {
  const form = options.form ?? "open";
  if (!Number.isInteger(degree) || degree < 1 || degree > 25) throw new GeometryDomainError("Spline degree must be an integer from 1 to 25.");
  const spline: Spline = {
    kind: "spline", form, degree, controlPoints,
    knots: options.knots ?? knotsForControl(controlPoints.length, degree, form),
    weights: options.weights ?? controlPoints.map(() => 1),
  };
  checkSplineControl(spline);
  return spline;
}

function spanControl(spline: Spline, index: number, first: bigint, last: bigint, origin?: Point): readonly HomogeneousPoint[] {
  const data = spanData(spline, index, origin);
  const { degree } = spline;
  const rows = (u: bigint) => Array.from({ length: degree }, (_, i) => spanRow(degree, i + 1, data.knots, u));
  const left = rows(first);
  const right = rows(last);
  return Array.from({ length: degree + 1 }, (_, j) =>
    spanBlossom(data, level => (level <= degree - j ? left : right)[level - 1], blend));
}

/** Homogeneous coordinates expressed on the exact binary64 lattice.
 * All controls in a patch share a common homogeneous denominator.
 */
export type ExactBezierPole = Readonly<{ x: bigint; y: bigint; w: bigint }>;
export function sameExactBezierPoint(a: ExactBezierPole, b: ExactBezierPole): boolean {
  return a.x * b.w === b.x * a.w && a.y * b.w === b.y * a.w;
}

export function splitExactBezier(patch: readonly ExactBezierPole[]): readonly [readonly ExactBezierPole[], readonly ExactBezierPole[]] {
  return splitBernstein(patch,
    (a, b) => ({ x: a.x + b.x, y: a.y + b.y, w: a.w + b.w }),
    ({ x, y, w }, bits) => ({ x: x << bits, y: y << bits, w: w << bits }));
}

type RationalBezierPole = ExactBezierPole & Readonly<{ d: bigint }>;

function exactPole(pole: RationalBezierPole): RationalBezierPole {
  const divisor = integerGcd(integerGcd(integerGcd(pole.d, pole.w), pole.x), pole.y);
  return { x: pole.x / divisor, y: pole.y / divisor, w: pole.w / divisor, d: pole.d / divisor };
}

function exactBlendWeights(n: bigint, d: bigint): Readonly<{ n: bigint; d: bigint }> {
  if (!n || n === d) return { n, d };
  const factor = integerGcd(d, n);
  return { n: n / factor, d: d / factor };
}

function exactBlend(a: RationalBezierPole, b: RationalBezierPole, { n, d }: ReturnType<typeof exactBlendWeights>): RationalBezierPole {
  if (!n) return a;
  if (n === d) return b;
  const common = integerGcd(a.d, b.d);
  const m = (d - n) * (b.d / common);
  const k = n * (a.d / common);
  return exactPole({ x: m * a.x + k * b.x, y: m * a.y + k * b.y, w: m * a.w + k * b.w, d: a.d * b.d / common * d });
}

function latticePole(point: Point, weight: bigint): RationalBezierPole {
  return { x: lattice(point.x) * weight, y: lattice(point.y) * weight, w: weight, d: 1n };
}

export function exactSplineBezierPatch(spline: Spline, span: SplineSpan): readonly ExactBezierPole[] {
  const { poles, knots } = spanPoles(spline, span.index);
  const { degree } = spline;
  const rows = (u: bigint) => Array.from({ length: degree }, (_, i) => {
    const ratios = spanBlendRow(degree, i + 1, knots, u, exactBlendWeights);
    const scale = ratios.reduce((common, { n, d }) =>
      !n || n === d ? common : common / integerGcd(common, d) * d, 1n);
    const coefficients = ratios.map(({ n, d }) => {
      const b = !n ? 0n : n === d ? scale : n * (scale / d);
      return { a: scale - b, b };
    });
    return { coefficients, scale };
  });
  const left = rows(lattice(span.start));
  const right = rows(lattice(span.end));
  const weights = poles.map(({ weight }) => lattice(weight));
  const mass = weights.reduce(integerGcd, 0n);
  const controls = poles.map(({ point }, i) => latticePole(point, weights[i] / mass));
  const patch = Array.from({ length: degree + 1 }, (_, j) => {
    const row = (level: number) => (level <= degree - j ? left : right)[level - 1];
    let denominator = 1n;
    for (let level = 1; level <= degree; level++) denominator *= row(level).scale;
    const pole = spanBlossom<ExactBezierPole, { a: bigint; b: bigint }>({ controls }, level => row(level).coefficients,
      (first, second, { a, b }) => ({
        x: first.x * a + second.x * b, y: first.y * a + second.y * b, w: first.w * a + second.w * b,
      }));
    return exactPole({ ...pole, d: denominator });
  });
  const denominator = patch.reduce((d, pole) => d / integerGcd(d, pole.d) * pole.d, 1n);
  const homogeneous = patch.map(({ x, y, w, d }) => {
    const factor = denominator / d;
    return { x: x * factor, y: y * factor, w: w * factor };
  });
  const divisor = homogeneous.reduce((g, { w, x, y }) => g === 1n ? g : integerGcd(integerGcd(integerGcd(g, w), x), y), 0n);
  return homogeneous.map(({ x, y, w }) => ({ x: x / divisor, y: y / divisor, w: w / divisor }));
}

export type SplineJet = Readonly<{ point: Point; first: Point; second: Point }>;

type ScaledJet = Readonly<{ first: Readonly<Record<keyof Point, Scaled>>; second: Readonly<Record<keyof Point, Scaled>> }>;

function jetFromPatch(control: readonly HomogeneousPoint[], start: bigint, end: bigint, sample: bigint): ScaledJet {
  const degree = control.length - 1;
  const delta = end - start;
  const weights = blendWeights(sample - start, delta);
  let level = control;
  let penultimate: readonly HomogeneousPoint[] = [];
  let antepenultimate: readonly HomogeneousPoint[] = [];
  while (level.length > 1) {
    if (level.length === 2) penultimate = level;
    if (level.length === 3) antepenultimate = level;
    level = level.slice(1).map((point, i) => blend(level[i], point, weights));
  }
  const [h] = level;
  const inverse = scaledRatio(unit, delta);
  const derivative = scaledProduct(scaled(degree), inverse);
  const acceleration = scaledProduct(scaled(degree - 1), scaledProduct(derivative, inverse));
  const sub = (a: Scaled, b: Scaled) => scaledSum(a, { ...b, significand: -b.significand });
  const first = (key: keyof HomogeneousPoint) => scaledProduct(derivative, sub(penultimate[1][key], penultimate[0][key]));
  const second = (key: keyof HomogeneousPoint) => degree === 1 ? zero : scaledProduct(acceleration,
    sub(sub(antepenultimate[2][key], antepenultimate[1][key]), sub(antepenultimate[1][key], antepenultimate[0][key])));
  const firstWeight = first("weight");
  const secondWeight = second("weight");
  const position = { x: ratioScaled(h.x, h.weight), y: ratioScaled(h.y, h.weight) };
  const velocity = (axis: keyof Point) => ratioScaled(sub(first(axis), scaledProduct(firstWeight, position[axis])), h.weight);
  const speed = { x: velocity("x"), y: velocity("y") };
  const curvature = (axis: keyof Point) => ratioScaled(
    sub(sub(second(axis), scaledProduct(secondWeight, position[axis])), scaledProduct(firstWeight, scaledProduct(scaled(2), speed[axis]))),
    h.weight,
  );
  return { first: speed, second: { x: curvature("x"), y: curvature("y") } };
}

/** First and second derivatives with respect to the original knot parameter. */
export function splineJet(spline: Spline, parameter: number, side?: SplineSide): SplineJet {
  const sample = sampleParameter(spline, parameter, side);
  const index = splineSpanIndex(spline, sample, side);
  const start = splineKnotUnits(spline, index);
  const end = splineKnotUnits(spline, index + 1);
  const origin = spline.controlPoints[(index - spline.degree) % spline.controlPoints.length];
  const sampleUnits = lattice(sample);
  const jet = jetFromPatch(spanControl(spline, index, start, end, origin), start, end, sampleUnits);
  const finite = (value: ScaledJet["first"]): Point =>
    ({ x: scaledQuotient(value.x, massOne), y: scaledQuotient(value.y, massOne) });
  return { point: evaluateSpan(spline, index, sampleUnits), first: finite(jet.first), second: finite(jet.second) };
}

type SplinePatch = Readonly<{ control: readonly HomogeneousPoint[]; points: readonly Point[]; breakBefore: boolean }>;
const cachedPatches = new WeakMap<Spline, readonly SplinePatch[]>();

function splinePatches(spline: Spline): readonly SplinePatch[] {
  const prior = cachedPatches.get(spline);
  if (prior) return prior;
  const result = splineSpans(spline).map(({ index, start, end, breakBefore }) => {
    const control = spanControl(spline, index, lattice(start), lattice(end));
    return { control, points: control.map(cartesian), breakBefore };
  });
  if (Object.isFrozen(spline)) cachedPatches.set(spline, result);
  return result;
}

function splitPatch(patch: SplinePatch): readonly [SplinePatch, SplinePatch] {
  let level = patch.control;
  const left = [level[0]];
  const right = [level.at(-1)!];
  while (level.length > 1) {
    level = level.slice(1).map((control, i) => blend(level[i], control, midpointWeights));
    left.push(level[0]);
    right.push(level.at(-1)!);
  }
  right.reverse();
  return [{ control: left, points: left.map(cartesian), breakBefore: patch.breakBefore },
    { control: right, points: right.map(cartesian), breakBefore: false }];
}

function hullDeviation(points: readonly Point[]): number {
  const first = points[0];
  let offsets = points.map(point => ({ x: point.x - first.x, y: point.y - first.y }));
  let scale = 1;
  if (!offsets.every(finitePoint)) {
    scale = 2;
    offsets = points.map(point => ({ x: point.x / 2 - first.x / 2, y: point.y / 2 - first.y / 2 }));
  }
  const extent = Math.max(...offsets.map(point => Math.max(Math.abs(point.x), Math.abs(point.y))));
  if (extent === 0) return 0;
  const end = offsets.at(-1)!;
  const vx = end.x / extent;
  const vy = end.y / extent;
  const length = Math.hypot(vx, vy);
  const nx = length ? vx / length : 0;
  const ny = length ? vy / length : 0;
  let deviation = 0;
  for (let i = 1; i < offsets.length - 1; i++) {
    const x = offsets[i].x / extent;
    const y = offsets[i].y / extent;
    const t = Math.min(length, Math.max(0, x * nx + y * ny));
    deviation = Math.max(deviation, Math.hypot(x - t * nx, y - t * ny));
  }
  return deviation * extent * scale;
}

/** Point paths for display/plot. A chord is within the caller's error when
 * every positive-weight Cartesian Bézier control lies within that distance.
 */
export function splineStroke(spline: Spline, tolerance: number, maxPoints = 65536): readonly (readonly Point[])[] {
  if (!Number.isFinite(tolerance) || tolerance <= 0) throw new GeometryDomainError("Spline projection needs a positive, finite error allowance.");
  const result: Point[][] = [];
  let path: Point[] = [];
  let count = 0;
  for (const patch of splinePatches(spline)) {
    if (!path.length || patch.breakBefore) {
      path = [patch.points[0]];
      result.push(path);
      count++;
    }
    const pending = [{ patch, depth: 0 }];
    while (pending.length) {
      const { patch: current, depth } = pending.pop()!;
      const deviation = hullDeviation(current.points);
      if (deviation <= tolerance) {
        path.push(current.points.at(-1)!);
        count++;
      } else {
        if (depth >= 64) throw new GeometryDomainError(precision);
        const [left, right] = splitPatch(current);
        pending.push({ patch: right, depth: depth + 1 }, { patch: left, depth: depth + 1 });
      }
      if (count + pending.length > maxPoints) {
        throw new GeometryDomainError("Spline projection exceeds its point budget at this scale. Use a smaller display scale or a larger plotting error.");
      }
    }
  }
  return result;
}

export type SplineBox = Readonly<{ minX: number; minY: number; maxX: number; maxY: number }>;
function hullBox(points: readonly Point[]): SplineBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

const cachedExtents = new WeakMap<Spline, readonly Point[]>();
export function splineExtentPoints(spline: Spline): readonly Point[] {
  const prior = cachedExtents.get(spline);
  if (prior) return prior;
  const origin = spline.controlPoints[0];
  const difference = (p: Point, factor: number) => ({ x: p.x / factor - origin.x / factor, y: p.y / factor - origin.y / factor });
  const factor = spline.controlPoints.every(p => finitePoint(difference(p, 1))) ? 1 : 2;
  const controlPoints = spline.controlPoints.map(p => difference(p, factor));
  let total: SplineBox | undefined;
  for (const patch of splinePatches({ ...spline, controlPoints })) {
    const original = hullBox(patch.points);
    const width = original.maxX / 2 - original.minX / 2;
    const height = original.maxY / 2 - original.minY / 2;
    const xAllowance = width * 2 ** -26;
    const yAllowance = height * 2 ** -26;
    const pending = [patch];
    while (pending.length) {
      const part = pending.pop()!;
      const hull = hullBox(part.points);
      const line = hullBox([part.points[0], part.points.at(-1)!]);
      const dx = Math.max(xAllowance, 4 * coordinateStep(hull.minX), 4 * coordinateStep(hull.maxX));
      const dy = Math.max(yAllowance, 4 * coordinateStep(hull.minY), 4 * coordinateStep(hull.maxY));
      if (line.minX - hull.minX > dx || hull.maxX - line.maxX > dx ||
          line.minY - hull.minY > dy || hull.maxY - line.maxY > dy) {
        pending.push(...splitPatch(part));
        continue;
      }
      total = total ? {
        minX: Math.min(hull.minX, total.minX), maxX: Math.max(hull.maxX, total.maxX),
        minY: Math.min(hull.minY, total.minY), maxY: Math.max(hull.maxY, total.maxY),
      } : hull;
    }
  }
  if (!total) return [];
  const world = (point: Point): Point => ({
    x: roundLatticeRatio(lattice(origin.x) + BigInt(factor) * lattice(point.x), 1n),
    y: roundLatticeRatio(lattice(origin.y) + BigInt(factor) * lattice(point.y), 1n),
  });
  const result = [world({ x: total.minX, y: total.minY }), world({ x: total.maxX, y: total.maxY })];
  if (Object.isFrozen(spline)) cachedExtents.set(spline, result);
  return result;
}

export function splineRegionHit(spline: Spline, box: SplineBox, window: boolean,
    segmentCrosses: (box: SplineBox, from: Point, to: Point) => boolean): boolean {
  const local = (point: Point, scale: number) => ({
    x: point.x / scale - box.minX / scale, y: point.y / scale - box.minY / scale,
  });
  const opposite = { x: box.maxX, y: box.maxY };
  const factor = finitePoint(local(opposite, 1)) && spline.controlPoints.every(point => finitePoint(local(point, 1))) ? 1 : 2;
  const corner = local(opposite, factor);
  const localSpline = { ...spline, controlPoints: spline.controlPoints.map(point => local(point, factor)) };
  const localBox = { minX: 0, minY: 0, maxX: corner.x, maxY: corner.y };
  return localSplineRegionHit(localSpline, localBox, window, segmentCrosses);
}

function localSplineRegionHit(spline: Spline, box: SplineBox, window: boolean,
    segmentCrosses: (box: SplineBox, from: Point, to: Point) => boolean): boolean {
  const inside = ({ x, y }: Point) => x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY;
  const pending = [...splinePatches(spline)];
  let checked = 0;
  while (pending.length) {
    const patch = pending.pop()!;
    const hull = hullBox(patch.points);
    const first = patch.points[0];
    const last = patch.points.at(-1)!;
    if (window) {
      if (!inside(first) || !inside(last)) return false;
      if (inside({ x: hull.minX, y: hull.minY }) && inside({ x: hull.maxX, y: hull.maxY })) continue;
    } else {
      if (hull.minX > box.maxX || hull.maxX < box.minX || hull.minY > box.maxY || hull.maxY < box.minY) continue;
      if (inside(first) || inside(last)) return true;
    }
    const dx = 4 * Math.max(coordinateStep(hull.minX), coordinateStep(hull.maxX));
    const dy = 4 * Math.max(coordinateStep(hull.minY), coordinateStep(hull.maxY));
    const chord = hullBox([first, last]);
    // Stop only once the curve hull and chord are indistinguishable in
    // the local coordinate cells of both axes.
    const confined = chord.minX - hull.minX <= dx && hull.maxX - chord.maxX <= dx &&
      chord.minY - hull.minY <= dy && hull.maxY - chord.maxY <= dy;
    if (window && confined) {
      if (hull.minX + dx < box.minX || hull.minY + dy < box.minY ||
          hull.maxX - dx > box.maxX || hull.maxY - dy > box.maxY) return false;
    } else if (!window && confined && hullDeviation(patch.points) <= Math.min(dx, dy)) {
      if (segmentCrosses({
        minX: box.minX - dx, minY: box.minY - dy,
        maxX: box.maxX + dx, maxY: box.maxY + dy,
      }, first, last)) return true;
    } else pending.push(...splitPatch(patch));
    if (++checked > 65536) throw new GeometryDomainError("Spline selection exceeds its subdivision budget. Use a larger region.");
  }
  return window;
}

export function svgSplinePath(spline: Spline, project: (point: Point) => Point, tolerance: number): string | undefined {
  // Apply the display/plot affine map to the authoritative controls first.
  // This avoids rounding world-coordinate samples before local projection.
  const controlPoints = spline.controlPoints.map(project);
  if (!controlPoints.every(finitePoint)) return;
  const projected = { ...spline, controlPoints };
  const drawing: string[] = [];
  for (const path of splineStroke(projected, tolerance)) {
    for (const [index, point] of path.entries()) drawing.push(`${index ? "L" : "M"} ${point.x} ${point.y}`);
  }
  return drawing.join(" ");
}

export function splineSeamMatchesFirstDerivative(spline: Spline): boolean {
  const spans = splineSpans(spline);
  const endpoint = (span: SplineSpan, parameter: number) => {
    const a = lattice(span.start);
    const b = lattice(span.end);
    const origin = evaluateSpan(spline, span.index, lattice(parameter));
    return jetFromPatch(spanControl(spline, span.index, a, b, origin), a, b, lattice(parameter)).first;
  };
  const first = endpoint(spans[0], spans[0].start);
  const lastSpan = spans.at(-1)!;
  const last = endpoint(lastSpan, lastSpan.end);
  const magnitude = maximumMagnitude(maximumMagnitude(first.x, first.y), maximumMagnitude(last.x, last.y));
  const allowance = scaledProduct(magnitude, scaled(2 ** -26));
  return withinScaled(first.x, last.x, allowance) && withinScaled(first.y, last.y, allowance);
}

export function splineEndpointDirections(spline: Spline): readonly [Point, Point] {
  const patches = splinePatches(spline);
  const first = patches[0].points;
  const last = patches.at(-1)!.points;
  const difference = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
  return [difference(first[1], first[0]), difference(last.at(-1)!, last.at(-2)!)];
}

export function expandPeriodicSpline(spline: Spline): Pick<Spline, "knots" | "controlPoints" | "weights"> {
  if (spline.form !== "periodic") return spline;
  const count = spline.controlPoints.length;
  const degree = spline.degree;
  const controlPoints = Array.from({length: count + degree}, (_, i) => spline.controlPoints[i % count]);
  const weights = Array.from({length: count + degree}, (_, i) => spline.weights[i % count]);
  const exactKnots = Array.from({length: count + 2 * degree + 1}, (_, i) => splineKnotUnits(spline, i));
  const knots = exactKnots.map(value => roundLatticeRatio(value, 1n));
  if (knots.some((value, i) => i > 0 && value === knots[i - 1] && exactKnots[i] !== exactKnots[i - 1])) {
    throw new GeometryDomainError("Periodic spline extension knots cannot be represented without merging distinct knots.");
  }
  return { controlPoints, weights, knots };
}

function binomial(n: number, k: number): bigint {
  let result = 1n;
  const count = Math.min(k, n - k);
  for (let i = 1; i <= count; i++) result = result * BigInt(n - i + 1) / BigInt(i);
  return result;
}

const massOne = scaled(1);
const homogeneousZero: HomogeneousPoint = { x: zero, y: zero, weight: zero };
function scaleHomogeneous(point: HomogeneousPoint, scale: Scaled): HomogeneousPoint {
  return { x: scaledProduct(point.x, scale), y: scaledProduct(point.y, scale), weight: scaledProduct(point.weight, scale) };
}
function sumHomogeneous(a: HomogeneousPoint, b: HomogeneousPoint): HomogeneousPoint {
  return { x: scaledSum(a.x, b.x), y: scaledSum(a.y, b.y), weight: scaledSum(a.weight, b.weight) };
}
function divideHomogeneous(point: HomogeneousPoint, divisor: number): HomogeneousPoint {
  const { significand, exponent } = scaled(divisor);
  return scaleHomogeneous(point, scaled(1 / significand, -exponent));
}

// Bernstein degree elevation via multiplication by (u + (1-u))^r.
// This changes the basis, keeping the homogeneous polynomial unchanged.
function elevateBernstein(control: readonly HomogeneousPoint[], degree: number): readonly HomogeneousPoint[] {
  const prior = control.length - 1;
  const increment = degree - prior;
  if (increment === 0) return control;
  return Array.from({ length: degree + 1 }, (_, i) => {
    const divisor = binomial(degree, i);
    let point = homogeneousZero;
    for (let j = Math.max(0, i - increment); j <= Math.min(prior, i); j++) {
      const value = binomial(prior, j) * binomial(increment, i - j);
      point = sumHomogeneous(point, scaleHomogeneous(control[j], scaledRatio(value, divisor)));
    }
    return point;
  });
}

type BasisRow = Map<number, number>;
/**
 * Extracts homogeneous Bézier coefficients of each target B-spline basis
 * function from the same knot spans used by the evaluated curve.
 */
function splineBasisRows(spline: Spline, span: SplineSpan): readonly BasisRow[] {
  const degree = spline.degree;
  const knots = Array.from({ length: 2 * degree }, (_, j) => splineKnotUnits(spline, span.index - degree + 1 + j));
  const rows = (u: bigint) => Array.from({ length: degree }, (_, i) => spanRow(degree, i + 1, knots, u));
  const first = rows(lattice(span.start));
  const last = rows(lattice(span.end));
  return Array.from({ length: degree + 1 }, (_, i) => {
    const values = Array.from({ length: degree + 1 }, (_, j) => {
      const index = (span.index - degree + j) % spline.controlPoints.length;
      return new Map([[index, 1]]);
    });
    for (let level = 1; level <= degree; level++) {
      const selected = (level <= degree - i ? first : last)[level - 1];
      for (let j = degree; j >= level; j--) {
        const weights = selected[degree - j];
        if (weights === "last") continue;
        if (weights === "first") {
          values[j] = values[j - 1];
          continue;
        }
        const alpha = scaledQuotient(weights.alpha, massOne);
        const beta = scaledQuotient(weights.beta, massOne);
        const row: BasisRow = new Map();
        for (const [column, coefficient] of values[j - 1]) row.set(column, coefficient * beta);
        for (const [column, coefficient] of values[j]) row.set(column, (row.get(column) ?? 0) + coefficient * alpha);
        values[j] = row;
      }
    }
    return values[degree];
  });
}

type BasisEquation = { coefficients: BasisRow; value: HomogeneousPoint; pivot: number };
function putEquation(pivots: Map<number, BasisEquation>, coefficients: BasisRow, value: HomogeneousPoint): void {
  while (coefficients.size) {
    let leading = Infinity;
    for (const [column, coefficient] of coefficients) {
      if (coefficient === 0) coefficients.delete(column);
      else if (column < leading) leading = column;
    }
    if (!Number.isFinite(leading)) return;
    const pivot = coefficients.get(leading)!;
    if (!Number.isFinite(pivot)) throw new GeometryDomainError(precision);
    coefficients.delete(leading);
    let prior = pivots.get(leading);
    if (!prior || Math.abs(prior.pivot) < Math.abs(pivot)) {
      const normalized = new Map([...coefficients].map(([column, coefficient]) => [column, coefficient / pivot]));
      const replacement = { coefficients: normalized, value: divideHomogeneous(value, pivot), pivot };
      pivots.set(leading, replacement);
      if (!prior) return;
      coefficients = prior.coefficients;
      value = prior.value;
      prior = replacement;
      for (const [column, coefficient] of prior.coefficients) {
        const previous = coefficients.get(column) ?? 0;
        const next = previous - coefficient;
        if (Math.abs(next) <= 4 * Number.EPSILON * Math.max(Math.abs(previous), Math.abs(coefficient))) coefficients.delete(column);
        else coefficients.set(column, next);
      }
      value = sumHomogeneous(value, scaleHomogeneous(prior.value, scaled(-1)));
    } else {
      for (const [column, coefficient] of prior.coefficients) {
        const previous = coefficients.get(column) ?? 0;
        const subtract = coefficient * pivot;
        const next = previous - subtract;
        if (Math.abs(next) <= 4 * Number.EPSILON * Math.max(Math.abs(previous), Math.abs(subtract))) coefficients.delete(column);
        else coefficients.set(column, next);
      }
      value = sumHomogeneous(value, scaleHomogeneous(prior.value, scaled(-pivot)));
    }
  }
}

function magnitude(value: Scaled): Scaled {
  return { ...value, significand: Math.abs(value.significand) };
}
function maximumMagnitude(a: Scaled, b: Scaled): Scaled {
  const aa = magnitude(a);
  const bb = magnitude(b);
  if (!aa.significand) return bb;
  if (!bb.significand) return aa;
  return aa.exponent > bb.exponent || (aa.exponent === bb.exponent && aa.significand >= bb.significand) ? aa : bb;
}
function withinScaled(a: Scaled, b: Scaled, allowance: Scaled): boolean {
  const difference = magnitude(scaledSum(a, { ...b, significand: -b.significand }));
  if (!difference.significand) return true;
  return Boolean(allowance.significand && (difference.exponent < allowance.exponent ||
    (difference.exponent === allowance.exponent && difference.significand <= allowance.significand)));
}

function matchesHomogeneous(source: readonly HomogeneousPoint[], target: readonly HomogeneousPoint[],
    sourceSpan: readonly HomogeneousPoint[]): boolean {
  const relative = scaled(2 ** -26);
  for (let i = 0; i < source.length; i++) {
    const expected = source[i].weight;
    if (!withinScaled(expected, target[i].weight, scaledProduct(expected, relative))) return false;
  }
  for (const axis of ["x", "y"] as const) {
    // The full original span owns the physical scale in each axis.
    // A newly inserted interval may have a sub-ULP coordinate variation
    // near a dominant weight, without making the entire curve unresolved.
    let limit = zero;
    for (const point of sourceSpan) limit = maximumMagnitude(limit, ratioScaled(point[axis], point.weight));
    const allowed = scaledProduct(limit, relative);
    for (let i = 0; i < source.length; i++) {
      if (!withinScaled(ratioScaled(source[i][axis], source[i].weight),
        ratioScaled(target[i][axis], target[i].weight), allowed)) return false;
    }
  }
  return true;
}

function refinementPairs(spline: Spline, frame: Spline): readonly { source: SplineSpan; target: SplineSpan }[] {
  const [start, end] = splineDomain(spline);
  const targetDomain = splineDomain(frame);
  if (start > targetDomain[0] || end < targetDomain[1]) throw new GeometryDomainError("The new spline interval extends outside the source curve.");
  const before = splineSpans(spline);
  let index = 0;
  return splineSpans(frame).map(target => {
    while (before[index] && before[index].end <= target.start) index++;
    const source = before[index];
    if (!source || source.start > target.start || source.end < target.end) {
      throw new GeometryDomainError("Spline refinement must preserve original interval boundaries.");
    }
    return { source, target };
  });
}

function checkRefinementJet(spline: Spline, result: Spline, source: SplineSpan, target: SplineSpan, sample: bigint): void {
  const a = lattice(source.start);
  const b = lattice(source.end);
  const first = lattice(target.start);
  const last = lattice(target.end);
  const origin = evaluateSpan(spline, source.index, sample);
  const sourcePatch = spanControl(spline, source.index, a, b, origin);
  const targetPatch = spanControl(result, target.index, first, last, origin);
  const expected = jetFromPatch(sourcePatch, a, b, sample);
  const actual = jetFromPatch(targetPatch, first, last, sample);
  const inverse = scaledRatio(unit, last - first);
  const degree = result.degree;
  const rounding = scaled(degree * degree * 2 ** -26);
  for (const axis of ["x", "y"] as const) {
    let extent = zero;
    for (const point of sourcePatch) extent = maximumMagnitude(extent, ratioScaled(point[axis], point.weight));
    let naturalScale = scaledProduct(extent, inverse);
    for (const order of ["first", "second"] as const) {
      const exact = expected[order][axis];
      const allowance = scaledProduct(maximumMagnitude(exact, naturalScale), rounding);
      if (!withinScaled(exact, actual[order][axis], allowance)) throw new GeometryDomainError(precision);
      naturalScale = scaledProduct(naturalScale, inverse);
    }
  }
}

function verifyRefinement(spline: Spline, result: Spline, pairs = refinementPairs(spline, result)): Spline {
  checkSplineControl(result);
  for (const { source, target } of pairs) {
    const a = lattice(target.start);
    const b = lattice(target.end);
    const local = evaluateSpan(spline, source.index, a);
    const expected = elevateBernstein(spanControl(spline, source.index, a, b, local), result.degree);
    const actual = spanControl(result, target.index, a, b, local);
    const sourceSpan = source.start === target.start && source.end === target.end ? expected
      : spanControl(spline, source.index, lattice(source.start), lattice(source.end), local);
    if (!matchesHomogeneous(expected, actual, sourceSpan)) throw new GeometryDomainError(precision);
    checkRefinementJet(spline, result, source, target, a);
    checkRefinementJet(spline, result, source, target, b);
  }
  return result;
}

/**
 * Transform an existing NURBS into a known containing knot/degree basis.
 * The solve uses every Bernstein coefficient of every nonzero interval,
 * not a sample fit. Re-extracting the admitted binary64 control frame
 * checks the complete rational span after coordinate rounding.
 */
export function reexpressSpline(spline: Spline, degree: number, knots: readonly number[]): Spline {
  return reexpressInterval(spline, degree, knots, spline.form);
}

export function splineSubcurve(spline: Spline, start: number, end: number): Spline {
  const domain = splineDomain(spline);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < domain[0] || end > domain[1] || start >= end) {
    throw new GeometryDomainError("Choose a positive interval within the original spline domain.");
  }
  const { degree, form } = spline;
  const count = spline.controlPoints.length + (form === "periodic" ? degree : 0);
  const rawWeights = spline.weights.map(lattice);
  const mass = rawWeights.reduce(integerGcd, 0n);
  let poles = Array.from({ length: count }, (_, i) => {
    const index = i % spline.controlPoints.length;
    return latticePole(spline.controlPoints[index], rawWeights[index] / mass);
  });
  let knots = Array.from({ length: count + degree + 1 }, (_, index) => splineKnotUnits(spline, index));
  const fullMultiplicity = (parameter: bigint) => {
    const repeats = knots.filter(knot => knot === parameter).length;
    for (let i = repeats; i <= degree; i++) {
      const last = knots.findLastIndex(knot => knot <= parameter);
      poles = insertKnotPoles(poles, degree, knots, parameter, last, i, (a, b, n, d) =>
        exactBlend(a, b, exactBlendWeights(n, d)));
      knots.splice(last + 1, 0, parameter);
    }
  };
  const first = lattice(start);
  const last = lattice(end);
  fullMultiplicity(first);
  // Reversing the frame maps the upper boundary to the lower insertion
  // side, including when it is the original active right domain endpoint.
  const reverseFrame = () => {
    poles.reverse();
    knots = knots.reverse().map(knot => -knot);
  };
  reverseFrame();
  fullMultiplicity(-last);
  reverseFrame();
  const begin = knots.indexOf(first);
  const finish = knots.lastIndexOf(last);
  const trimmed = poles.slice(begin, finish - degree);
  const controlPoints = trimmed.map(({ x, y, w }) => ({ x: roundLatticeRatio(x, w), y: roundLatticeRatio(y, w) }));
  const weights = trimmed.map(({ w, d }) => roundLatticeRatio(w * mass, d));
  const result: Spline = {
    kind: "spline", form: "open", degree, controlPoints, weights,
    knots: knots.slice(begin, finish + 1).map(knot => roundLatticeRatio(knot, 1n)),
  };
  return verifyRefinement(spline, result);
}

function reexpressInterval(spline: Spline, degree: number, knots: readonly number[], form: SplineForm): Spline {
  const count = knots.length - (form === "periodic" ? 1 : degree + 1);
  const box = hullBox(spline.controlPoints);
  const origin = {
    x: Math.min(box.maxX, Math.max(box.minX, 0)), y: Math.min(box.maxY, Math.max(box.minY, 0)),
  };
  const frame: Spline = { ...spline, form, degree, knots, controlPoints: Array<Point>(count).fill(origin), weights: Array<number>(count).fill(1) };
  const pivots = new Map<number, BasisEquation>();
  const pairs = refinementPairs(spline, frame);
  for (const { source, target } of pairs) {
    const elevated = elevateBernstein(spanControl(spline, source.index, lattice(target.start), lattice(target.end), origin), degree);
    for (const [i, row] of splineBasisRows(frame, target).entries()) putEquation(pivots, row, elevated[i]);
  }
  const values = Array<HomogeneousPoint>(count);
  const controlPoints = Array<Point>(count);
  const weights = Array<number>(count);
  for (let i = count - 1; i >= 0; i--) {
    const row = pivots.get(i);
    // A control with zero support inside the active domain belongs to the
    // dormant outer frame. Prefer its original control and weight there.
    const fallback = Math.min(i, spline.controlPoints.length - 1);
    let value = row?.value ?? homogeneous(spline.controlPoints[fallback], spline.weights[fallback], origin);
    if (row) for (const [column, coefficient] of row.coefficients) {
      value = sumHomogeneous(value, scaleHomogeneous(values[column], scaled(-coefficient)));
    }
    values[i] = value;
    weights[i] = scaledQuotient(value.weight, massOne);
    if (!(weights[i] > 0)) throw new GeometryDomainError(precision);
    const coordinate = (axis: keyof Point) => scaledQuotient(
      scaledSum(value[axis], scaledProduct(value.weight, scaled(origin[axis]))), value.weight);
    controlPoints[i] = { x: coordinate("x"), y: coordinate("y") };
  }
  return verifyRefinement(spline, { ...frame, controlPoints, weights }, pairs);
}

// Boehm's rational insertion update is adapted from ezdxf 1.4.3,
// BSpline._insert_knot_rational (Manfred Moitzi, MIT), with exact source
// knot ratios and shared scaled homogeneous arithmetic.
function insertKnotPoles<T>(poles: readonly T[], degree: number, knots: readonly bigint[], at: bigint, last: number,
    repeats: number, mix: (a: T, b: T, numerator: bigint, denominator: bigint) => T): T[] {
  return Array.from({ length: poles.length + 1 }, (_, i) => {
    if (i <= last - degree) return poles[i];
    if (i > last - repeats) return poles[i - 1];
    return mix(poles[i - 1], poles[i], at - knots[i], knots[i + degree] - knots[i]);
  });
}

export function refineSplineKnot(spline: Spline, parameter: number, knots: readonly number[]): Spline {
  if (spline.form === "periodic") return reexpressSpline(spline, spline.degree, knots);
  const { controlPoints: before, weights: prior, degree } = spline;
  const last = spline.knots.findLastIndex(knot => knot <= parameter);
  const repeats = spline.knots.filter(knot => knot === parameter).length;
  const poles = before.map((point, index) => ({ point, weight: prior[index] }));
  const updated = insertKnotPoles(poles, degree, spline.knots.map(lattice), lattice(parameter), last, repeats,
    ({ point: origin, weight: first }, { point: next, weight: second }, n, d) => {
      const result = blend(homogeneous(origin, first), homogeneous(next, second), blendWeights(n, d));
      const coordinate = (axis: keyof Point) => origin[axis] === next[axis] ? origin[axis] : scaledQuotient(result[axis], result.weight);
      return { point: { x: coordinate("x"), y: coordinate("y") }, weight: first === second ? first : scaledQuotient(result.weight, massOne) };
    });
  return verifyRefinement(spline, { ...spline, controlPoints: updated.map(pole => pole.point), weights: updated.map(pole => pole.weight), knots });
}

export type SplineIntervalMapping = Readonly<{
  source: readonly [number, number];
  output: readonly [number, number];
}>;

/** Join already clamped source pieces through a common geometric seam.
 * Full multiplicity retains independently weighted one-sided controls.
 */
export function spliceSplineIntervals(suffix: Spline, prefix: Spline, period: bigint): Readonly<{
  spline: Spline; intervals: readonly SplineIntervalMapping[];
}> {
  const { degree } = suffix;
  const firstDomain = splineDomain(suffix);
  const secondDomain = splineDomain(prefix);
  if (prefix.degree !== degree || !samePoint(suffix.controlPoints.at(-1)!, prefix.controlPoints[0])) {
    throw new GeometryDomainError("The retained spline intervals do not meet at an exactly representable seam.");
  }
  const origin = lattice(firstDomain[0]);
  const length = lattice(secondDomain[1]) + period - origin;
  const candidates = [
    { shift: 0n, numerator: 1n, denominator: 1n },
    { shift: -period, numerator: 1n, denominator: 1n },
    { shift: -origin, numerator: 1n, denominator: 1n },
    { shift: -origin, numerator: unit, denominator: length },
  ];
  for (const { shift, numerator, denominator } of candidates) {
    const map = (source: Spline, offset: bigint): Spline | undefined => {
      let knots: number[];
      try {
        knots = source.knots.map(knot => roundLatticeRatio((lattice(knot) + offset) * numerator, denominator));
      } catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
        return;
      }
      for (let i = 1; i < knots.length; i++) {
        const exact = (lattice(source.knots[i]) - lattice(source.knots[i - 1])) * numerator;
        const realized = (lattice(knots[i]) - lattice(knots[i - 1])) * denominator;
        const difference = realized > exact ? realized - exact : exact - realized;
        if (exact && (!realized || (difference << 26n) > exact)) return;
      }
      const result = { ...source, knots };
      const actualSpans = splineSpans(result);
      for (const [i, span] of splineSpans(source).entries()) {
        const actual = actualSpans[i];
        const local = splinePoint(source, span.start);
        const before = spanControl(source, span.index, lattice(span.start), lattice(span.end), local);
        if (!actual || !matchesHomogeneous(before,
          spanControl(result, actual.index, lattice(actual.start), lattice(actual.end), local), before)) return;
      }
      return result;
    };
    const first = map(suffix, shift);
    const second = map(prefix, shift + period);
    if (!first || !second || splineDomain(first)[1] !== splineDomain(second)[0]) continue;
    const spline = createControlSpline([...first.controlPoints, ...second.controlPoints], degree, {
      weights: [...first.weights, ...second.weights],
      knots: [...first.knots, ...second.knots.slice(degree + 1)],
    });
    return { spline, intervals: [{ source: firstDomain, output: splineDomain(first) }, { source: secondDomain, output: splineDomain(second) }] };
  }
  throw new GeometryDomainError("The wrapped spline knot intervals cannot be retained at available precision. Try cuts on the same side of the seam.");
}

/** Reparameterize a clamped frame without changing its rational locus.
 * A negative traversal reverses control, weight and original knot order together.
 */
export function splineAffineFrame(source: Spline, start: number, end: number, reversed = false): Spline {
  const [first, last] = splineDomain(source);
  const lo = lattice(first);
  const hi = lattice(last);
  const length = hi - lo;
  const output = lattice(start);
  const scale = lattice(end) - output;
  if (!(scale > 0n)) throw new GeometryDomainError("Join needs a positive output spline interval.");
  const order = reversed ? source.knots.toReversed() : source.knots;
  const knots = order.map(knot => {
    const part = reversed ? hi - lattice(knot) : lattice(knot) - lo;
    return roundLatticeRatio(output * length + part * scale, length);
  });
  for (let i = 1; i < order.length; i++) {
    if (order[i] !== order[i - 1] && knots[i] === knots[i - 1]) {
      throw new GeometryDomainError("Join cannot preserve distinct knots on this output interval.");
    }
  }
  const result: Spline = { ...source, knots, form: "open",
    controlPoints: reversed ? source.controlPoints.toReversed() : source.controlPoints,
    weights: reversed ? source.weights.toReversed() : source.weights };
  const sourceSpans = splineSpans(source);
  const resultSpans = splineSpans(result);
  if (resultSpans.length !== sourceSpans.length) throw new GeometryDomainError("Join cannot retain the original spline spans.");
  for (const [index, target] of resultSpans.entries()) {
    const prior = sourceSpans[reversed ? sourceSpans.length - 1 - index : index];
    const local = splinePoint(source, reversed ? prior.end : prior.start, reversed ? "left" : "right");
    const patch = spanControl(source, prior.index, lattice(prior.start), lattice(prior.end), local);
    const resultPatch = spanControl(result, target.index, lattice(target.start), lattice(target.end), local);
    const expected = reversed ? patch.toReversed() : patch;
    if (!matchesHomogeneous(expected, resultPatch, patch)) {
      throw new GeometryDomainError("Join cannot preserve the spline under the output knot mapping.");
    }
  }
  return result;
}
