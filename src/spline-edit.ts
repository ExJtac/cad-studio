import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { checkSplineFit } from "./spline-fit.ts";
import { checkSplineControl, reexpressSpline, refineSplineKnot, splineDomain, splineKnotUnits, type Spline, type SplineExchange } from "./spline.ts";

export type SplineEdit =
  | Readonly<{ kind: "move-control"; index: number; point: Point }>
  | Readonly<{ kind: "weight"; index: number; weight: number }>
  | Readonly<{ kind: "add-control"; after: number; point: Point; weight?: number; knot?: number }>
  | Readonly<{ kind: "delete-control"; index: number; knotIndex?: number }>
  | Readonly<{ kind: "insert-knot"; parameter: number }>
  | Readonly<{ kind: "elevate"; degree: number }>
  | Readonly<{ kind: "reverse" }>
  | Readonly<{ kind: "purge-fit" }>;

export type SplineEditResult = Readonly<{ spline: Spline; removedFitData: boolean }>;
const precision = "The spline edit cannot preserve its knot intervals at available precision.";
const abs = (value: bigint) => value < 0n ? -value : value;
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const negate = ({ x, y }: Point): Point => ({ x: -x || 0, y: -y || 0 });

function controlIndex(spline: Spline, index: number): number {
  if (!Number.isInteger(index) || index < 1 || index > spline.controlPoints.length) {
    throw new GeometryDomainError("Specify an existing control vertex number.");
  }
  return index - 1;
}

function greville(spline: Spline, index: number): bigint {
  let sum = 0n;
  for (let i = 1; i <= spline.degree; i++) sum += splineKnotUnits(spline, index + i);
  return sum;
}

function cycleIndex(value: bigint, start: bigint, period: bigint): bigint {
  return ((value - start) % period + period) % period + start;
}

function sortedInsert(knots: readonly number[], parameter: number): readonly number[] {
  const after = knots.findIndex(knot => knot > parameter);
  return after < 0 ? [...knots, parameter] : [...knots.slice(0, after), parameter, ...knots.slice(after)];
}

function defaultInsertion(spline: Spline, after: number): number {
  const [start, end] = splineDomain(spline);
  const sum = greville(spline, after) + greville(spline, after + 1);
  const denominator = BigInt(2 * spline.degree);
  const wanted = spline.form === "periodic"
    ? cycleIndex(sum, lattice(start) * denominator, (lattice(end) - lattice(start)) * denominator)
    : sum;
  const candidate = roundLatticeRatio(wanted, denominator);
  if (candidate > start && candidate < end &&
      greville(spline, after) !== greville(spline, after + 1) &&
      spline.knots.filter(knot => knot === candidate).length < spline.degree + 1) return candidate;

  let best: { knot: number; distance: bigint } | undefined;
  for (let i = 1; i < spline.knots.length; i++) {
    const a = spline.knots[i - 1];
    const b = spline.knots[i];
    if (a < start || b > end || a >= b) continue;
    const midpoint = roundLatticeRatio(lattice(a) + lattice(b), 2n);
    if (midpoint <= a || midpoint >= b) continue;
    const distance = abs(lattice(midpoint) * denominator - wanted);
    if (!best || distance < best.distance) best = { knot: midpoint, distance };
  }
  if (!best) throw new GeometryDomainError("No distinct knot fits between those supports. Enter a representable interior knot explicitly.");
  return best.knot;
}

function selectedKnotToDelete(spline: Spline, index: number, override?: number): number {
  const [start, end] = splineDomain(spline);
  const periodic = spline.form === "periodic";
  const controlCount = spline.controlPoints.length - 1;
  if (controlCount < (periodic ? 2 : spline.degree + 1)) throw new GeometryDomainError("Deleting this vertex leaves too few spline controls.");
  const keepsDomain = (position: number) => {
    const afterDeletion = (i: number) => spline.knots[i < position ? i : i + 1];
    const first = periodic ? 0 : spline.degree;
    return afterDeletion(first) === start && afterDeletion(controlCount) === end;
  };
  if (override !== undefined) {
    const position = override - 1;
    if (!Number.isInteger(override) || position < 0 || position >= spline.knots.length || !keepsDomain(position)) {
      throw new GeometryDomainError("Choose an existing knot that can be removed without changing the spline domain.");
    }
    return position;
  }
  const wanted = greville(spline, index);
  const degree = BigInt(spline.degree);
  const site = periodic ? cycleIndex(wanted, lattice(start) * degree, (lattice(end) - lattice(start)) * degree) : wanted;
  let best: { index: number; distance: bigint } | undefined;
  for (let position = 0; position < spline.knots.length; position++) {
    if (!keepsDomain(position)) continue;
    const distance = abs(lattice(spline.knots[position]) * degree - site);
    if (!best || distance < best.distance) best = { index: position, distance };
  }
  if (!best) throw new GeometryDomainError("No existing knot can be removed without changing the spline domain.");
  return best.index;
}

export function hasSplineFitData(spline: Spline): boolean {
  const { fit, exchange } = spline;
  return Boolean(fit || exchange?.fitPoints.length || exchange?.fitTolerance !== undefined ||
    exchange?.startTangent || exchange?.endTangent);
}

function pruneFit(spline: Spline): SplineEditResult {
  const { fit: _priorFit, exchange, ...core } = spline;
  const removedFitData = hasSplineFitData(spline);
  if (!removedFitData) return { spline, removedFitData: false };
  if (!exchange) return { spline: core, removedFitData };
  const { normalZ, knotTolerance, controlTolerance } = exchange;
  const metadata = normalZ !== undefined || knotTolerance !== undefined || controlTolerance !== undefined
    ? { fitPoints: [], ...(normalZ === undefined ? {} : { normalZ }),
      ...(knotTolerance === undefined ? {} : { knotTolerance }),
      ...(controlTolerance === undefined ? {} : { controlTolerance }) }
    : undefined;
  return { spline: { ...core, ...(metadata ? { exchange: metadata } : {}) }, removedFitData };
}

/** Keep exchange facts that still apply after replacing the control or fit definition. */
export function replaceSplineFrame(source: Spline, frame: Spline): Spline {
  const { exchange } = pruneFit(source).spline;
  return exchange ? { ...frame, exchange } : frame;
}

function validateEdit(prior: Spline, result: Spline): Spline {
  try { checkSplineControl(result); }
  catch (error) {
    if (prior.form === "closed" && error instanceof GeometryDomainError && /meet at its endpoints/.test(error.message)) {
      throw new GeometryDomainError("This edit breaks the closed spline seam. Edit its closing controls together in Properties.");
    }
    throw error;
  }
  checkSplineFit(result);
  return result;
}

function reverseSiteOrder(points: readonly Point[], keepSeam: boolean): readonly Point[] {
  if (keepSeam && points.length > 1 && !samePoint(points[0], points.at(-1)!)) {
    return [points[0], ...points.slice(1).reverse()];
  }
  return [...points].reverse();
}

function reverseTangents<T extends Pick<SplineExchange, "startTangent" | "endTangent">>(value: T) {
  const { startTangent, endTangent, ...remaining } = value;
  return { ...remaining, ...(endTangent ? { startTangent: negate(endTangent) } : {}),
    ...(startTangent ? { endTangent: negate(startTangent) } : {}) };
}

function reverseSpline(spline: Spline): Spline {
  const [start, end] = splineDomain(spline);
  const center = lattice(start) + lattice(end);
  const sourceKnots = [...spline.knots].reverse();
  const knots = sourceKnots.map(knot => roundLatticeRatio(center - lattice(knot), 1n));
  for (let i = 1; i < knots.length; i++) {
    const source = lattice(sourceKnots[i - 1]) - lattice(sourceKnots[i]);
    const target = lattice(knots[i]) - lattice(knots[i - 1]);
    if (source !== 0n && (target <= 0n || abs(target - source) * (1n << 26n) > source)) {
      throw new GeometryDomainError(precision);
    }
  }
  const { controlPoints, weights, degree, form } = spline;
  const count = controlPoints.length;
  const order = controlPoints.map((_, i) => form === "periodic"
    ? ((degree - 1 - i) % count + count) % count : count - 1 - i);
  const keepSeam = form !== "open";
  return {
    ...spline, knots, controlPoints: order.map(i => controlPoints[i]), weights: order.map(i => weights[i]),
    ...(spline.fit ? { fit: { ...reverseTangents(spline.fit), points: reverseSiteOrder(spline.fit.points, keepSeam) } } : {}),
    ...(spline.exchange ? { exchange: { ...reverseTangents(spline.exchange),
      fitPoints: reverseSiteOrder(spline.exchange.fitPoints, keepSeam) } } : {}),
  };
}

function clampedClosed(spline: Spline): boolean {
  const { degree, knots, controlPoints } = spline;
  const [start, end] = splineDomain(spline);
  return spline.form === "closed" && knots[0] === start && knots[degree] === start &&
    knots[controlPoints.length] === end && knots.at(-1) === end &&
    samePoint(controlPoints[0], controlPoints.at(-1)!);
}

function insertSplineKnot(spline: Spline, parameter: number): Spline {
  const [start, end] = splineDomain(spline);
  if (!Number.isFinite(parameter) || parameter < start || parameter > end) {
    throw new GeometryDomainError("Choose a finite refinement knot in the original spline domain.");
  }
  const knot = spline.form === "periodic" && parameter === end ? start : parameter;
  const multiplicity = spline.knots.filter(value => value === knot).length;
  if (multiplicity >= spline.degree + 1) throw new GeometryDomainError("The refinement knot already has maximum multiplicity.");
  return refineSplineKnot(spline, knot, sortedInsert(spline.knots, knot));
}

function elevateSpline(spline: Spline, degree: number): Spline {
  if (!Number.isInteger(degree) || degree < spline.degree || degree > 25) {
    throw new GeometryDomainError("Choose a spline degree at least the current degree and at most 25.");
  }
  if (degree === spline.degree) return spline;
  const [start, end] = splineDomain(spline);
  const increment = degree - spline.degree;
  const knots: number[] = [];
  for (const [i, knot] of spline.knots.entries()) {
    knots.push(knot);
    if ((i === 0 || spline.knots[i - 1] !== knot) && knot >= start &&
        (spline.form === "periodic" ? knot < end : knot <= end)) {
      knots.push(...Array<number>(increment).fill(knot));
    }
  }
  return reexpressSpline(spline, degree, knots);
}

export function planSplineEdit(spline: Spline, operation: SplineEdit): SplineEditResult {
  if (operation.kind === "purge-fit") return pruneFit(spline);
  if (operation.kind === "reverse") return { spline: validateEdit(spline, reverseSpline(spline)), removedFitData: false };
  if (operation.kind === "insert-knot" || operation.kind === "elevate") {
    const result = operation.kind === "insert-knot" ? insertSplineKnot(spline, operation.parameter) : elevateSpline(spline, operation.degree);
    return { spline: result === spline ? spline : validateEdit(spline, result), removedFitData: false };
  }

  const controlPoints = [...spline.controlPoints];
  const weights = [...spline.weights];
  let knots = spline.knots;
  if (operation.kind === "add-control") {
    const index = controlIndex(spline, operation.after);
    if (index === controlPoints.length - 1 && spline.form !== "periodic") {
      throw new GeometryDomainError("Choose the first of two adjoining control vertices.");
    }
    const knot = operation.knot ?? defaultInsertion(spline, index);
    const [start, end] = splineDomain(spline);
    if (!Number.isFinite(knot) || !(knot > start && knot < end)) {
      throw new GeometryDomainError("Enter a finite interior knot in the original spline domain.");
    }
    knots = sortedInsert(knots, knot);
    controlPoints.splice(index + 1, 0, operation.point);
    weights.splice(index + 1, 0, operation.weight ?? 1);
  } else {
    const index = controlIndex(spline, operation.index);
    if (operation.kind === "move-control") {
      if (samePoint(controlPoints[index], operation.point)) return { spline, removedFitData: false };
      const coupled = clampedClosed(spline) && (index === 0 || index === controlPoints.length - 1);
      controlPoints[index] = operation.point;
      if (coupled) controlPoints[index === 0 ? controlPoints.length - 1 : 0] = operation.point;
    } else if (operation.kind === "weight") {
      if (weights[index] === operation.weight) return { spline, removedFitData: false };
      weights[index] = operation.weight;
    } else {
      const removed = selectedKnotToDelete(spline, index, operation.knotIndex);
      knots = spline.knots.filter((_, i) => i !== removed);
      controlPoints.splice(index, 1);
      weights.splice(index, 1);
    }
  }
  const purged = pruneFit(spline);
  const edited = validateEdit(spline, { ...purged.spline, controlPoints, weights, knots });
  return { spline: edited, removedFitData: purged.removedFitData };
}
