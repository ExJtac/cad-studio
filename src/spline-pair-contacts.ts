import { GeometryDomainError } from "./analytic.ts";
import { compareFraction, componentBounds, exactBezierPointAt, integerGcd, powerCoefficients, sameExactBezierPoint,
  type ExactBezierPole, type Fraction } from "./bernstein.ts";
import { patchSupportContacts, refineConicContact, sameContactRoot, type ConicContactCell } from "./ellipse-contacts.ts";
import { exactSplineBezierPatch, splineSpans, type Spline, type SplineSpan } from "./spline.ts";
import { mergeSplineContacts, type SplineContact } from "./spline-contacts.ts";
import { addPower, algebraicPatchEquation, pairFiber, projectPair, SplinePairBudget, trimPower,
  type FiberPolynomial, type IntegerPolynomial } from "./spline-pair-algebra.ts";

type Patch = readonly ExactBezierPole[];
type BezierSpan = Readonly<{ span: SplineSpan; patch: Patch }>;
const zero = { n: 0n, d: 1n };
const one = { n: 1n, d: 1n };
const overlap = "Coincident spline boundaries overlap a finite target interval and cannot define isolated cuts.";
const constant = "A constant target spline interval meets the boundary at multiple source parameters. Choose a boundary with an isolated cutting station.";

function homogeneousPower(patch: Patch) {
  const scale = patch.reduce((d, { x, y, w }) => integerGcd(integerGcd(integerGcd(d, x), y), w), 0n);
  return {
    x: trimPower([...powerCoefficients(patch.map(p => p.x / scale))]),
    y: trimPower([...powerCoefficients(patch.map(p => p.y / scale))]),
    w: trimPower([...powerCoefficients(patch.map(p => p.w / scale))]),
  };
}

function equation(
  targetCoordinate: IntegerPolynomial, targetWeight: IntegerPolynomial,
  boundaryCoordinate: IntegerPolynomial, boundaryWeight: IntegerPolynomial,
): FiberPolynomial {
  const rows = Array.from({ length: Math.max(boundaryCoordinate.length, boundaryWeight.length) }, (_, i) =>
    addPower(targetCoordinate.map(value => value * (boundaryWeight[i] ?? 0n)), targetWeight, -(boundaryCoordinate[i] ?? 0n)));
  while (rows.at(-1)?.length === 0) rows.pop();
  return rows;
}

function disjoint(a: Patch, b: Patch): boolean {
  return (["x", "y"] as const).some(axis => {
    const [a0, a1] = componentBounds(a, axis);
    const [b0, b1] = componentBounds(b, axis);
    return compareFraction(a1, b0) < 0n || compareFraction(b1, a0) < 0n;
  });
}

function sameHomogeneousPatch(a: Patch, b: Patch): boolean {
  if (a.length !== b.length) return false;
  const x = a[0].w;
  const y = b[0].w;
  return a.every((pole, i) => pole.x * y === b[i].x * x && pole.y * y === b[i].y * x && pole.w * y === b[i].w * x);
}

function rationalStation(patch: Patch, t: Fraction): ConicContactCell {
  return { bounds: [t, t], patch: [exactBezierPointAt(patch, t.n, t.d)], original: patch, polynomial: [-t.n, t.d - t.n] };
}

function midpoint(a: Fraction, b: Fraction): Fraction {
  const n = a.n * b.d + b.n * a.d;
  const d = 2n * a.d * b.d;
  const factor = integerGcd(n, d);
  return { n: n / factor, d: d / factor };
}

type ProjectedEvent = { cell: ConicContactCell; side: SplineContact["side"] };

function interiorSample(a: ProjectedEvent, b: ProjectedEvent, budget: SplinePairBudget): Fraction {
  for (;;) {
    const left = a.cell.bounds[1];
    const right = b.cell.bounds[0];
    if (compareFraction(left, right) < 0n) return midpoint(left, right);
    if (!a.cell.isolation && !b.cell.isolation) budget.exhausted();
    budget.charge(16);
    if (a.cell.isolation) a.cell = refineConicContact(a.cell);
    if (b.cell.isolation) b.cell = refineConicContact(b.cell);
  }
}

function compareEvents(a: ProjectedEvent, b: ProjectedEvent, budget: SplinePairBudget): number {
  if (a === b) return 0;
  for (;;) {
    if (sameContactRoot(a.cell, b.cell, budget.polynomialWork)) return 0;
    if (compareFraction(a.cell.bounds[1], b.cell.bounds[0]) <= 0n) return -1;
    if (compareFraction(b.cell.bounds[1], a.cell.bounds[0]) <= 0n) return 1;
    if (!a.cell.isolation && !b.cell.isolation) budget.exhausted();
    budget.charge(16);
    if (a.cell.isolation) a.cell = refineConicContact(a.cell);
    if (b.cell.isolation) b.cell = refineConicContact(b.cell);
  }
}

function pairedSpanContacts(target: BezierSpan, boundary: BezierSpan, owner: Spline, budget: SplinePairBudget): SplineContact[] {
  if (disjoint(target.patch, boundary.patch)) return [];
  const targetConstant = target.patch.every(pole => sameExactBezierPoint(pole, target.patch[0]));
  if (!targetConstant && (sameHomogeneousPatch(target.patch, boundary.patch) ||
      sameHomogeneousPatch(target.patch, boundary.patch.toReversed()))) throw new GeometryDomainError(overlap);
  const a = homogeneousPower(target.patch);
  const b = homogeneousPower(boundary.patch);
  const fx = equation(a.x, a.w, b.x, b.w);
  const fy = equation(a.y, a.w, b.y, b.w);
  if (!fx.length && !fy.length) throw new GeometryDomainError(constant);
  const projection = projectPair(fx, fy, budget, a.w);
  const isolated = projection.events.flatMap(polynomial => {
    budget.charge(polynomial.length * polynomial.length);
    const hits = patchSupportContacts<ProjectedEvent>(target.patch, algebraicPatchEquation(polynomial),
      (cell, start, end) => ({ cell, side: start ? "right" : end ? "left" : "interior" }), undefined, { lazySquarefree: true, polynomialWork: budget.polynomialWork });
    if (hits === "coincident") budget.exhausted();
    return hits;
  });
  const ordered = isolated.filter(event => event.side === "interior")
    .sort((a, b) => compareEvents(a, b, budget));
  const interior = ordered.filter((event, i) => i === 0 || compareEvents(ordered[i - 1], event, budget) !== 0);
  const all: ProjectedEvent[] = [
    isolated.find(event => event.side === "right") ?? { cell: rationalStation(target.patch, zero), side: "right" },
    ...interior,
    isolated.find(event => event.side === "left") ?? { cell: rationalStation(target.patch, one), side: "left" },
  ];
  if (projection.common) {
    for (let index = 1; index < all.length; index++) {
      const t = interiorSample(all[index - 1], all[index], budget);
      const fiber = pairFiber(fx, fy, rationalStation(target.patch, t), [-t.n, t.d], budget);
      if (fiber.boundary.length) throw new GeometryDomainError(targetConstant ? constant : overlap);
    }
  }
  const result: SplineContact[] = [];
  for (const event of all) {
    const annihilator = trimPower([...powerCoefficients(event.cell.polynomial)]);
    const fiber = pairFiber(fx, fy, event.cell, annihilator, budget);
    if (!fiber.boundary.length) continue;
    if (targetConstant) throw new GeometryDomainError(constant);
    result.push({ span: target.span, cell: fiber.target, side: event.side,
      paired: fiber.boundary.map(witness => ({ boundary: owner, span: boundary.span, ...witness })) });
  }
  return result;
}

export function splinePairContacts(
  target: Spline, boundary: Spline, budget = new SplinePairBudget(), targetSpan = (_span: SplineSpan) => true,
): readonly SplineContact[] {
  const patchFor = (spline: Spline, span: SplineSpan): BezierSpan => {
    budget.charge((spline.degree + 1) ** 2);
    return { span, patch: exactSplineBezierPatch(spline, span) };
  };
  const a = splineSpans(target).filter(targetSpan).map(span => patchFor(target, span));
  const b = splineSpans(boundary).map(span => patchFor(boundary, span));
  const result: SplineContact[] = [];
  for (const first of a) for (const second of b) {
    budget.charge(1);
    result.push(...pairedSpanContacts(first, second, boundary, budget));
  }
  return mergeSplineContacts(result, budget.polynomialWork);
}
