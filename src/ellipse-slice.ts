import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { rationalContactFidelity, rationalCutFidelity, type ExactBezierPole } from "./bernstein.ts";
import type { Point } from "./cad.ts";
import { normalizeEllipsePhase } from "./ellipse-chart.ts";
import { ellipsePointAt, fullTurn, validateEllipse, type Ellipse } from "./ellipse.ts";
import { samePoint } from "./geometry.ts";

export type EllipseBoundary = Readonly<{ phase: bigint; point: Point; pick: Point; contact?: readonly ExactBezierPole[] }>;

export function sliceEllipse(ellipse: Ellipse, start: EllipseBoundary, end: EllipseBoundary, operation: "Break" | "Trim" | "Extend") {
  const phase = normalizeEllipsePhase(start.phase);
  const ellipseSlicePrecision = `${operation} cannot retain the sliced ellipse at this precision. Choose more widely spaced cuts.`;
  const span = end.phase - start.phase;
  const startParameter = roundLatticeRatio(phase, 1n);
  const sweep = roundLatticeRatio(span, 1n);
  if (!(startParameter < fullTurn && sweep > 0 && sweep < fullTurn)) {
    throw new GeometryDomainError(ellipseSlicePrecision);
  }
  const step = 1n << BigInt(Math.max(0, span.toString(2).length - 53));
  const lower = span / step * step;
  const upper = span === lower ? lower : lower + step;
  // Two adjacent sweeps bound the exact intended duration. The nearest
  // sweep can reproduce the rounded end less faithfully than its neighbor
  // after adding the stored start; keep the neighbor only if it certifies.
  const options = [sweep, roundLatticeRatio(lattice(sweep) === lower ? upper : lower, 1n)];
  for (const sweepParameter of new Set(options)) {
    if (!(sweepParameter > 0 && sweepParameter < fullTurn)) continue;
    const shape = { ...ellipse, startParameter, sweepParameter };
    const first = ellipsePointAt(shape, 0);
    const last = ellipsePointAt(shape, 1);
    if (samePoint(first, last) || !ellipseBoundaryFidelity(ellipse, first, start) || !ellipseBoundaryFidelity(ellipse, last, end)) continue;
    validateEllipse(shape);
    return shape;
  }
  throw new GeometryDomainError(ellipseSlicePrecision);
}

function ellipseBoundaryFidelity(ellipse: Ellipse, actual: Point, expected: EllipseBoundary): boolean {
  if (!Number.isFinite(actual.x) || !Number.isFinite(actual.y)) return false;
  const realized = { x: lattice(actual.x), y: lattice(actual.y), w: 1n };
  if (expected.contact) return rationalContactFidelity(realized, expected.contact,
    { x: lattice(ellipse.center.x), y: lattice(ellipse.center.y) });
  return rationalCutFidelity(realized, [{ x: lattice(expected.point.x), y: lattice(expected.point.y), w: 1n }],
    lattice(expected.pick.x), lattice(expected.pick.y));
}

