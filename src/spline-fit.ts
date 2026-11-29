import { GeometryDomainError, coordinateStep, exactDelta, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { createControlSpline, splineDomain, splineEndpointDirections, splinePoint,
  type Spline, type SplineFit, type SplineForm } from "./spline.ts";

const numericPrecision = "The requested spline fit cannot be represented at the available coordinate precision.";
const unit = lattice(1);
const abs = (value: bigint) => value < 0n ? -value : value;
const finite = ({ x, y }: Point) => Number.isFinite(x) && Number.isFinite(y);
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const scalePoint = (p: Point, amount: number): Point => ({ x: p.x * amount, y: p.y * amount });

function fitParameters(fit: SplineFit, form: SplineForm): readonly number[] {
  const { points, parameterization, tolerance } = fit;
  const closed = form !== "open";
  if (points.length < (closed ? 3 : 2) || !points.every(finite)) {
    throw new GeometryDomainError(closed ? "A closed spline needs at least three finite fit points." : "Provide at least two finite fit points.");
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) throw new GeometryDomainError("Spline fit tolerance must be finite and nonnegative.");
  if (parameterization !== "chord" && parameterization !== "centripetal" && parameterization !== "uniform") {
    throw new GeometryDomainError("Choose chord, centripetal or uniform fit parameters.");
  }
  for (const tangent of [fit.startTangent, fit.endTangent]) {
    if (!tangent) continue;
    if (form === "periodic") throw new GeometryDomainError("A periodic fit spline has no start or end tangent.");
    if (!finite(tangent) || (!tangent.x && !tangent.y)) throw new GeometryDomainError("Spline tangency needs a finite, nonzero direction.");
  }
  const sites = closed ? [...points, points[0]] : points;
  const vectors = sites.slice(1).map((point, i) => exactDelta(point, sites[i]));
  if (vectors.some(v => !v.x && !v.y)) throw new GeometryDomainError("Consecutive spline fit points must be distinct, including the closure.");
  if (parameterization === "uniform") return sites.map((_, i) => i / vectors.length);
  let magnitude = 0n;
  for (const { x, y } of vectors) {
    if (abs(x) > magnitude) magnitude = abs(x);
    if (abs(y) > magnitude) magnitude = abs(y);
  }
  const accumulated = [0];
  for (const { x, y } of vectors) {
    const chord = Math.hypot(roundLatticeRatio(x * unit, magnitude), roundLatticeRatio(y * unit, magnitude));
    accumulated.push(accumulated.at(-1)! + (parameterization === "chord" ? chord : Math.sqrt(chord)));
  }
  const total = accumulated.at(-1)!;
  const result = accumulated.map(value => value / total);
  if (result.some((t, i) => !Number.isFinite(t) || (i !== 0 && t <= result[i - 1]))) {
    throw new GeometryDomainError(numericPrecision);
  }
  return result;
}

function tridiagonal(lower: readonly number[], diagonal: readonly number[], upper: readonly number[], values: readonly number[]): number[] {
  const count = diagonal.length;
  const pivots = diagonal.slice();
  const result = values.slice();
  for (let i = 1; i < count; i++) {
    const ratio = lower[i] / pivots[i - 1];
    pivots[i] -= ratio * upper[i - 1];
    result[i] -= ratio * result[i - 1];
  }
  for (let i = count - 1; i >= 0; i--) {
    result[i] = (result[i] - (i < count - 1 ? upper[i] * result[i + 1] : 0)) / pivots[i];
  }
  return result;
}

function solveCurvatures(points: readonly Point[], parameters: readonly number[], fit: SplineFit, periodic: boolean): readonly Point[] {
  const count = points.length;
  const step = parameters.slice(1).map((t, index) => t - parameters[index]);
  const slope = step.map((h, i) => scalePoint(subtract(points[(i + 1) % count], points[i]), 1 / h));
  const lower = Array<number>(count).fill(0);
  const diagonal = Array<number>(count).fill(0);
  const upper = Array<number>(count).fill(0);
  const values = Array<Point>(count);
  for (let i = 0; i < count; i++) {
    if (!periodic && (i === 0 || i === count - 1)) {
      const first = i === 0;
      const wanted = first ? fit.startTangent : fit.endTangent;
      if (!wanted) {
        diagonal[i] = 1;
        values[i] = { x: 0, y: 0 };
        continue;
      }
      const boundarySlope = first ? slope[0] : slope.at(-1)!;
      const h = first ? step[0] : step.at(-1)!;
      const scale = Math.max(Math.abs(wanted.x), Math.abs(wanted.y));
      const axis = { x: wanted.x / scale, y: wanted.y / scale };
      const tangent = scalePoint(axis, Math.hypot(boundarySlope.x, boundarySlope.y) / Math.hypot(axis.x, axis.y));
      diagonal[i] = 2 * h;
      if (first) upper[i] = h;
      else lower[i] = h;
      values[i] = scalePoint(first ? subtract(boundarySlope, tangent) : subtract(tangent, boundarySlope), 6);
      continue;
    }
    const previous = i ? i - 1 : count - 1;
    lower[i] = step[previous];
    upper[i] = step[i];
    diagonal[i] = 2 * (lower[i] + upper[i]);
    values[i] = scalePoint(subtract(slope[i], slope[previous]), 6);
  }

  if (!periodic) {
    const x = tridiagonal(lower, diagonal, upper, values.map(point => point.x));
    const y = tridiagonal(lower, diagonal, upper, values.map(point => point.y));
    return x.map((value, i) => ({ x: value, y: y[i] }));
  }
  // Sherman–Morrison reduces the two cyclic corner entries to a rank-one
  // correction of the same tridiagonal interpolation system.
  const alpha = lower[0];
  const beta = upper[count - 1];
  const gamma = -diagonal[0];
  diagonal[0] -= gamma;
  diagonal[count - 1] -= alpha * beta / gamma;
  const correction = Array<number>(count).fill(0);
  correction[0] = gamma;
  correction[count - 1] = beta;
  const basis = tridiagonal(lower, diagonal, upper, correction);
  const ratio = alpha / gamma;
  function solve(axis: keyof Point) {
    const result = tridiagonal(lower, diagonal, upper, values.map(point => point[axis]));
    const factor = (result[0] + ratio * result[count - 1]) / (1 + basis[0] + ratio * basis[count - 1]);
    return result.map((value, i) => value - factor * basis[i]);
  }
  const x = solve("x");
  const y = solve("y");
  return x.map((value, i) => ({ x: value, y: y[i] }));
}

function fitCandidate(fit: SplineFit, form: SplineForm, parameters: readonly number[], indices: readonly number[]): Spline {
  const periodic = form === "periodic";
  const points = indices.map(i => fit.points[i]);
  if (form === "closed") points.push(points[0]);
  const selected = indices.map(i => parameters[i]);
  if (form !== "open") selected.push(1);
  const arms = points.map(point => exactDelta(point, points[0]));
  let frame = 0n;
  for (const { x, y } of arms) {
    if (abs(x) > frame) frame = abs(x);
    if (abs(y) > frame) frame = abs(y);
  }
  if (!frame) throw new GeometryDomainError("The spline fit points do not define a curve.");
  const relative = arms.map(({ x, y }) => ({
    x: roundLatticeRatio(x * unit, frame), y: roundLatticeRatio(y * unit, frame),
  }));
  const addArm = (point: number, arm: number) => {
    if (!Number.isFinite(arm)) throw new GeometryDomainError(numericPrecision);
    return roundLatticeRatio(lattice(point) * unit + frame * lattice(arm), unit);
  };
  const smooth = solveCurvatures(relative, selected, fit, periodic);
  const controls: Point[] = [];
  const knots: number[] = [];
  for (let i = 0; i < selected.length - 1; i++) {
    const next = (i + 1) % points.length;
    const h = selected[i + 1] - selected[i];
    const delta = subtract(relative[next], relative[i]);
    // Integrate the linear second derivative on this interval, then recover
    // the two Bézier controls using the one-sided first derivatives.
    const arm = (a: number, b: number, d: number, end: boolean) =>
      (end ? -d / 3 : d / 3) - h * h * (2 * a + b) / 18;
    controls.push(points[i], {
      x: addArm(points[i].x, arm(smooth[i].x, smooth[next].x, delta.x, false)),
      y: addArm(points[i].y, arm(smooth[i].y, smooth[next].y, delta.y, false)),
    }, {
      x: addArm(points[next].x, arm(smooth[next].x, smooth[i].x, delta.x, true)),
      y: addArm(points[next].y, arm(smooth[next].y, smooth[i].y, delta.y, true)),
    });
    knots.push(selected[i], selected[i], selected[i]);
  }
  knots.push(1);
  if (periodic) {
    // With a degree-three knot of multiplicity three, the first span
    // begins at control index two of the wrapped basis.
    controls.unshift(...controls.splice(-2));
  } else {
    knots.unshift(0);
    knots.push(1, 1, 1);
    controls.push(points.at(-1)!);
  }
  return { ...createControlSpline(controls, 3, { form, knots }), fit };
}

function tangentMatches(actual: Point, exact: Point): boolean {
  const max = (p: Point) => Math.max(Math.abs(p.x), Math.abs(p.y));
  const a = { x: actual.x / max(actual), y: actual.y / max(actual) };
  const b = { x: exact.x / max(exact), y: exact.y / max(exact) };
  const length = Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y);
  return (a.x * b.x + a.y * b.y) > 0 && Math.abs(a.x * b.y - a.y * b.x) <= Math.sqrt(Number.EPSILON) * length;
}

function fitMatches(spline: Spline, fit: SplineFit, parameters: readonly number[]): boolean {
  const [first, last] = splineDomain(spline);
  for (let i = 0; i < fit.points.length; i++) {
    const t = parameters[i];
    const u = t === 0 ? first : t === 1 ? last : (1 - t) * first + t * last;
    const actual = splinePoint(spline, u);
    const expected = fit.points[i];
    const endpoint = spline.form !== "periodic" && (i === 0 || (spline.form === "open" && i === fit.points.length - 1));
    const allowance = endpoint ? 0 : fit.tolerance;
    if (allowance) {
      if (Math.hypot(actual.x - expected.x, actual.y - expected.y) > allowance) return false;
    } else if (!(["x", "y"] as const).every(axis => Math.abs(actual[axis] - expected[axis]) <=
        4 * Math.max(coordinateStep(actual[axis]), coordinateStep(expected[axis])))) return false;
  }
  if (fit.startTangent || fit.endTangent) {
    const [start, end] = splineEndpointDirections(spline);
    if ((fit.startTangent && !tangentMatches(start, fit.startTangent)) ||
        (fit.endTangent && !tangentMatches(end, fit.endTangent))) return false;
  }
  return true;
}

/** Verify persisted fit provenance against the stored curve without refitting. */
export function checkSplineFit(spline: Spline): void {
  if (spline.fit && !fitMatches(spline, spline.fit, fitParameters(spline.fit, spline.form))) {
    throw new GeometryDomainError("The stored spline does not satisfy its authored fit points or tangencies.");
  }
}

export function createFitSpline(fit: SplineFit, form: SplineForm = "open"): Spline {
  const parameters = fitParameters(fit, form);
  let indices = fit.points.map((_, i) => i);
  let result = fitCandidate(fit, form, parameters, indices);
  if (!fitMatches(result, fit, parameters)) throw new GeometryDomainError(numericPrecision);
  if (!fit.tolerance) return result;
  const minimum = form === "open" ? 2 : 3;
  // Try a smaller interpolation spine while verifying each original site
  // against the requested residual; retain exact interpolation as fallback.
  while (indices.length > minimum) {
    const reduced = indices.filter((_, i) => i === 0 || i === indices.length - 1 || i % 2 === 0);
    if (reduced.length === indices.length || reduced.length < minimum) break;
    let candidate: Spline;
    try {
      candidate = fitCandidate(fit, form, parameters, reduced);
    } catch (error) {
      if (!(error instanceof GeometryDomainError)) throw error;
      break;
    }
    if (!fitMatches(candidate, fit, parameters)) break;
    result = candidate;
    indices = reduced;
  }
  return result;
}
