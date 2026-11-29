import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { rationalCutFidelity } from "./bernstein.ts";
import type { Point } from "./cad.ts";
import { normalizeEllipsePhase } from "./ellipse-chart.ts";
import { ellipsePointAt, fullTurn, validateEllipse, type Ellipse } from "./ellipse.ts";
import { samePoint } from "./geometry.ts";

export type EllipseBoundary = Readonly<{ phase: bigint; point: Point; pick: Point }>;

export function sliceEllipse(ellipse: Ellipse, start: EllipseBoundary, end: EllipseBoundary, operation: "Break" | "Trim" | "Extend") {
  const phase = normalizeEllipsePhase(start.phase);
  const ellipseSlicePrecision = `${operation} cannot retain the sliced ellipse at this precision. Choose more widely spaced cuts.`;
  const shape = { ...ellipse, startParameter: roundLatticeRatio(phase, 1n),
    sweepParameter: roundLatticeRatio(end.phase - start.phase, 1n) };
  if (!(shape.startParameter < fullTurn && shape.sweepParameter > 0 && shape.sweepParameter < fullTurn)) {
    throw new GeometryDomainError(ellipseSlicePrecision);
  }
  const startPoint = ellipsePointAt(shape, 0);
  const endPoint = ellipsePointAt(shape, 1);
  if (samePoint(startPoint, endPoint) || !ellipseBoundaryFidelity(startPoint, start) || !ellipseBoundaryFidelity(endPoint, end)) {
    throw new GeometryDomainError(ellipseSlicePrecision);
  }
  validateEllipse(shape);
  return shape;
}

function ellipseBoundaryFidelity(actual: Point, expected: EllipseBoundary): boolean {
  return Number.isFinite(actual.x) && Number.isFinite(actual.y) &&
    rationalCutFidelity({ x: lattice(actual.x), y: lattice(actual.y), w: 1n },
      [{ x: lattice(expected.point.x), y: lattice(expected.point.y), w: 1n }],
      lattice(expected.pick.x), lattice(expected.pick.y));
}

