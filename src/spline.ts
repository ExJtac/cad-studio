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
function scaledQuotient(numerator: Scaled, denominator: Scaled): number {
  if (numerator.significand === 0) return 0;
  const { significand, exponent } = scaled(numerator.significand / denominator.significand,
    numerator.exponent - denominator.exponent);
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

function expandedKnot(spline: Spline, index: number): bigint {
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

function spanData(spline: Spline, span: number, origin?: Point) {
  const { degree, controlPoints, weights } = spline;
  const count = controlPoints.length;
  const controls = Array.from({ length: degree + 1 }, (_, j) => {
    const index = (span - degree + j) % count;
    return homogeneous(controlPoints[index], weights[index], origin);
  });
  const knots = Array.from({ length: 2 * degree }, (_, j) => expandedKnot(spline, span - degree + 1 + j));
  return { controls, knots };
}

function spanRow(degree: number, level: number, knots: readonly bigint[], u: bigint): readonly BlendWeights[] {
  return Array.from({ length: degree - level + 1 }, (_, i) => {
    const j = degree - i;
    return blendWeights(u - knots[j - 1], knots[j + degree - level] - knots[j - 1]);
  });
}

// The active homogeneous de Boor recurrence is adapted from
// b-spline 2.0.2 (Thibaut Séguy, MIT). See THIRD_PARTY_NOTICES.md.
function spanBlossom(data: ReturnType<typeof spanData>,
    row: (level: number) => readonly BlendWeights[]): HomogeneousPoint {
  const work = data.controls.slice();
  const degree = work.length - 1;
  for (let level = 1; level <= degree; level++) {
    const weights = row(level);
    for (let j = degree; j >= level; j--) work[j] = blend(work[j - 1], work[j], weights[degree - j]);
  }
  return work[degree];
}

function evaluateSpan(spline: Spline, span: number, parameter: bigint): Point {
  const data = spanData(spline, span);
  return cartesian(spanBlossom(data, level => spanRow(spline.degree, level, data.knots, parameter)));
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
    spanBlossom(data, level => (level <= degree - j ? left : right)[level - 1]));
}

export type SplineJet = Readonly<{ point: Point; first: Point; second: Point }>;

/** First and second derivatives with respect to the original knot parameter. */
export function splineJet(spline: Spline, parameter: number, side?: SplineSide): SplineJet {
  const { degree } = spline;
  const sample = sampleParameter(spline, parameter, side);
  const index = splineSpanIndex(spline, sample, side);
  const start = expandedKnot(spline, index);
  const end = expandedKnot(spline, index + 1);
  const delta = end - start;
  const weights = blendWeights(lattice(sample) - start, delta);
  const origin = spline.controlPoints[(index - degree) % spline.controlPoints.length];
  let level = spanControl(spline, index, start, end, origin);
  let penultimate: readonly HomogeneousPoint[] = [];
  let antepenultimate: readonly HomogeneousPoint[] = [];
  while (level.length > 1) {
    if (level.length === 2) penultimate = level;
    if (level.length === 3) antepenultimate = level;
    level = level.slice(1).map((point, i) => blend(level[i], point, weights));
  }
  const [h] = level;
  const point = cartesian(h);
  const inverse = scaledRatio(unit, delta);
  const derivative = scaledProduct(scaled(degree), inverse);
  const acceleration = scaledProduct(scaled(degree - 1), scaledProduct(derivative, inverse));
  const sub = (a: Scaled, b: Scaled) => scaledSum(a, { ...b, significand: -b.significand });
  const first = (key: keyof HomogeneousPoint) => scaledProduct(derivative, sub(penultimate[1][key], penultimate[0][key]));
  const second = (key: keyof HomogeneousPoint) => degree === 1 ? zero : scaledProduct(acceleration,
    sub(sub(antepenultimate[2][key], antepenultimate[1][key]), sub(antepenultimate[1][key], antepenultimate[0][key])));
  const firstWeight = first("weight");
  const secondWeight = second("weight");
  const velocity = (axis: keyof Point) => scaledQuotient(sub(first(axis), scaledProduct(firstWeight, scaled(point[axis]))), h.weight);
  const speed = { x: velocity("x"), y: velocity("y") };
  const curvature = (axis: keyof Point) => scaledQuotient(
    sub(sub(second(axis), scaledProduct(secondWeight, scaled(point[axis]))), scaledProduct(firstWeight, scaled(speed[axis], 1))),
    h.weight,
  );
  return { point: evaluateSpan(spline, index, lattice(sample)), first: speed, second: { x: curvature("x"), y: curvature("y") } };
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
  return {
    minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
    minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)),
  };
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
  const exactKnots = Array.from({length: count + 2 * degree + 1}, (_, i) => expandedKnot(spline, i));
  const knots = exactKnots.map(value => roundLatticeRatio(value, 1n));
  if (knots.some((value, i) => i > 0 && value === knots[i - 1] && exactKnots[i] !== exactKnots[i - 1])) {
    throw new GeometryDomainError("Periodic spline extension knots cannot be represented without merging distinct knots.");
  }
  return { controlPoints, weights, knots };
}
