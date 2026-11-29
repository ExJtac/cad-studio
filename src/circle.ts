import { checkRadialExtent, exactDelta, finite, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";

type Circle = Extract<Shape, { kind: "circle" }>;
type ExactVector = { x: bigint; y: bigint };
const squareLength = ({ x, y }: ExactVector) => x * x + y * y;
// Squared denominator for a local linear fidelity budget of sqrt(EPSILON).
const fidelitySquaredDivisor = 1n << 52n;
const precisionMessage = "This circle cannot retain the picked geometry at available coordinate precision. Move the points nearer the origin or choose a wider span.";

export function circleFromRadius(center: Point, radius: number): Circle {
  finite(center.x);
  finite(center.y);
  if (!Number.isFinite(radius) || radius <= 0) throw new GeometryDomainError("Radius must be finite and positive.");
  checkRadialExtent(center, radius);
  return { kind: "circle", center, radius };
}

export function circleFromDiameter(center: Point, diameter: number): Circle {
  if (!Number.isFinite(diameter) || diameter <= 0) throw new GeometryDomainError("Diameter must be finite and positive.");
  const radius = diameter / 2;
  if (radius * 2 !== diameter) throw new GeometryDomainError(precisionMessage);
  return circleFromRadius(center, radius);
}

function floorSquareRoot(value: bigint): bigint {
  if (value < 2n) return value;
  let root = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (;;) {
    const next = (root + value / root) / 2n;
    if (next >= root) return root;
    root = next;
  }
}

// Round sqrt(numerator / denominator) in lattice units directly, without
// rounding the squared radius first. Shallow triangles can make one ulp matter.
function roundedRadius(numerator: bigint, denominator: bigint): number {
  const root = floorSquareRoot(numerator / denominator);
  const step = 1n << BigInt(Math.max(0, root.toString(2).length - 53));
  const lower = root / step;
  const midpoint = (2n * lower + 1n) * step;
  const comparison = 4n * numerator - denominator * midpoint * midpoint;
  const roundUp = comparison > 0n || (comparison === 0n && lower % 2n !== 0n);
  const radius = roundLatticeRatio((lower + BigInt(roundUp)) * step, 1n);
  if (!radius) throw new GeometryDomainError(precisionMessage);
  return radius;
}

function validatePicks(center: Point, radius: number, picks: readonly Point[], budget: bigint): Circle {
  const circle = circleFromRadius(center, radius);
  const reference = lattice(radius);
  const inner = reference > budget ? (reference - budget) ** 2n : 0n;
  const outer = (reference + budget) ** 2n;
  for (const pick of picks) {
    const squared = squareLength(exactDelta(pick, center));
    if (squared < inner || squared > outer) throw new GeometryDomainError(precisionMessage);
  }
  return circle;
}

export function circleFromDiameterEndpoints(first: Point, second: Point): Circle {
  for (const pick of [first, second]) {
    finite(pick.x);
    finite(pick.y);
  }
  const squared = squareLength(exactDelta(second, first));
  if (squared === 0n) throw new GeometryDomainError("Choose two distinct diameter endpoints.");
  const sumX = lattice(first.x) + lattice(second.x);
  const sumY = lattice(first.y) + lattice(second.y);
  const center = { x: roundLatticeRatio(sumX, 2n), y: roundLatticeRatio(sumY, 2n) };
  const radius = roundedRadius(squared, 4n);
  const budget = floorSquareRoot(squared / fidelitySquaredDivisor);
  const twiceShift = { x: 2n * lattice(center.x) - sumX, y: 2n * lattice(center.y) - sumY };
  if (squareLength(twiceShift) > (2n * budget) ** 2n) throw new GeometryDomainError(precisionMessage);
  return validatePicks(center, radius, [first, second], budget);
}

export function circleThroughPoints(first: Point, second: Point, third: Point): Circle {
  const points = [first, second, third];
  for (const pick of points) {
    finite(pick.x);
    finite(pick.y);
  }
  // A canonical origin makes every permutation use the same rational construction.
  const [a, b, c] = points.sort((left, right) => left.x - right.x || left.y - right.y);
  const ab = exactDelta(b, a);
  const ac = exactDelta(c, a);
  const abSquared = squareLength(ab);
  const acSquared = squareLength(ac);
  const bcSquared = squareLength(exactDelta(c, b));
  if (abSquared === 0n || bcSquared === 0n) throw new GeometryDomainError("Choose three distinct circumference points.");

  const cross = ab.x * ac.y - ab.y * ac.x;
  if (cross === 0n) throw new GeometryDomainError("The three circumference points are collinear.");
  const divisor = 2n * cross;
  const x = abSquared * ac.y - acSquared * ab.y;
  const y = ab.x * acSquared - ac.x * abSquared;
  const center = {
    x: roundLatticeRatio(lattice(a.x) * divisor + x, divisor),
    y: roundLatticeRatio(lattice(a.y) * divisor + y, divisor),
  };
  const radius = roundedRadius(x * x + y * y, divisor * divisor);
  const longest = [abSquared, acSquared, bcSquared].reduce((a, b) => a > b ? a : b);
  // Measure accepted incidence error against the altitude, not the potentially
  // enormous radius. Squared lattice distances retain errors hidden by hypot.
  const budget = floorSquareRoot(cross * cross / (longest * fidelitySquaredDivisor));
  return validatePicks(center, radius, points, budget);
}
