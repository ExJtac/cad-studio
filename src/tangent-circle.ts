import { floorSquareRoot, GeometryDomainError, lattice } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { circleFromRadius } from "./circle.ts";
import {
  type Center, type Line, type Round, type TangencyPick, type TangentCircleSource, type TangentRoundBranch,
  add, centerFrom, determinant, dot, exact, integerPoint, minus, multiply, norm, parseTangentPick, radicalSign, realized, root, scaled,
  scaledRoot, score, sign, square, squareBounds, tangentAmbiguous, tangentContact, tangentContactBudget, tangentPrecision,
  uniqueTangentWinner, verifyTangentContact, work,
} from "./tangent-support.ts";

export type { TangencyPick, TangentCircleSource } from "./tangent-support.ts";
type Locus = "isolated" | "parallel" | "concentric";
type TangentCircleConstruction = Readonly<{
  circle: Extract<TangentCircleSource, { kind: "circle" }>;
  contacts: readonly [Point, Point];
  locus: Locus;
}>;
type RoundLocus = TangentRoundBranch & Readonly<{ distance: bigint }>;
type Candidate = Readonly<{ center: Center; locus: Locus; first?: RoundLocus; second?: RoundLocus }>;

function linePair(a: Line, b: Line, radius: bigint): readonly Candidate[] {
  const d = a.direction;
  const e = b.direction;
  const delta = minus(b.origin, a.origin);
  const cross = determinant(d, e);
  const gap = determinant(d, delta);
  if (!cross) {
    if (!gap) throw new GeometryDomainError("Choose two different tangent supports. These lines are coincident.");
    if (square(gap) !== square(2n * radius) * a.lengthSquared) return [];

    // Orthogonally project the mean of the picks onto the midline. This
    // rational expression uses twice the midpoint to retain odd lattice sums.
    const doubledMidpoint = { x: a.origin.x + b.origin.x, y: a.origin.y + b.origin.y };
    const arm = minus({ x: a.pick.x + b.pick.x, y: a.pick.y + b.pick.y }, doubledMidpoint);
    const along = dot(d, arm);
    const center = centerFrom({ x: 0n, y: 0n },
      scaled(doubledMidpoint.x * a.lengthSquared + d.x * along),
      scaled(doubledMidpoint.y * a.lengthSquared + d.y * along), 2n * a.lengthSquared);
    return [{ center, locus: "parallel" }];
  }

  const lengthA = scaledRoot(a.lengthSquared);
  const lengthB = scaledRoot(b.lengthSquared);
  const originB = determinant(e, delta);
  const candidates: Candidate[] = [];
  for (const sideA of [-1n, 1n]) {
    const shiftA = multiply(lengthA, sideA * radius);
    for (const sideB of [-1n, 1n]) {
      const shiftB = add(scaled(originB), multiply(lengthB, sideB * radius));
      const center = centerFrom(a.origin,
        add(multiply(shiftA, e.x), multiply(shiftB, -d.x)),
        add(multiply(shiftA, e.y), multiply(shiftB, -d.y)), cross);
      candidates.push({ center, locus: "isolated" });
    }
  }
  return candidates;
}

function roundLoci(source: Round, radius: bigint): readonly RoundLocus[] {
  const outside = { distance: source.radius + radius, side: 1n, offsetSign: 1 };
  const difference = source.radius - radius;
  if (!difference) return [outside]; // A coincident circle has no isolated contact.
  return [outside, {
    distance: difference > 0n ? difference : -difference,
    side: -1n,
    offsetSign: sign(-difference),
  }];
}

function lineRound(line: Line, round: Round, radius: bigint): readonly Candidate[] {
  const d = line.direction;
  const distanceCross = determinant(d, minus(round.origin, line.origin));
  const lengthSquared = line.lengthSquared;
  const length = scaledRoot(lengthSquared);
  const candidates: Candidate[] = [];
  for (const side of [-1n, 1n]) {
    const signedRadius = side * radius;
    const offset = add(multiply(length, signedRadius), scaled(-distanceCross));
    for (const branch of roundLoci(round, radius)) {
      const limit = square(branch.distance) * lengthSquared;
      const rootKind = radicalSign(limit - square(radius) * lengthSquared - square(distanceCross),
        2n * signedRadius * distanceCross, lengthSquared);
      if (rootKind < 0) continue;
      const squaredOffset = squareBounds(offset);
      const squaredLimit = limit * work * work;
      const half = rootKind === 0 ? exact(0n) : root({ lo: squaredLimit - squaredOffset.hi, hi: squaredLimit - squaredOffset.lo });
      for (const solution of rootKind === 0 ? [1n] : [-1n, 1n]) {
        const along = multiply(half, solution);
        const center = centerFrom(round.origin,
          add(multiply(offset, -d.y), multiply(along, d.x)),
          add(multiply(offset, d.x), multiply(along, d.y)), lengthSquared);
        candidates.push({ center, locus: "isolated", second: branch });
      }
    }
  }
  return candidates;
}

function concentricCenter(a: Round, b: Round, first: RoundLocus, second: RoundLocus): Center {
  const p = minus(a.pick, a.origin);
  const q = minus(b.pick, b.origin);
  const r = a.radius * first.side * BigInt(first.offsetSign);
  const s = b.radius * second.side * BigInt(second.offsetSign);
  const direction = { x: r * p.x + s * q.x, y: r * p.y + s * q.y };
  const squaredLength = norm(direction);
  if (!squaredLength) throw new GeometryDomainError(tangentAmbiguous);
  // The floor of the ratio gives the exact integer square-root lower bound.
  // Grow the bound by one work unit unless the ratio is exactly a square.
  const bounded = (value: bigint) => {
    if (!value) return exact(0n);
    const numerator = square(value * first.distance * work);
    const floor = floorSquareRoot(numerator / squaredLength);
    return multiply({ lo: floor, hi: square(floor) * squaredLength === numerator ? floor : floor + 1n }, BigInt(sign(value)));
  };
  return centerFrom(a.origin, bounded(direction.x), bounded(direction.y), 1n);
}

function roundPair(a: Round, b: Round, radius: bigint): readonly Candidate[] {
  const delta = minus(b.origin, a.origin);
  const squaredDistance = norm(delta);
  if (!squaredDistance && a.radius === b.radius) {
    throw new GeometryDomainError("Choose two different tangent supports. These circles are coincident.");
  }
  const candidates: Candidate[] = [];
  for (const first of roundLoci(a, radius)) {
    for (const second of roundLoci(b, radius)) {
      const r = first.distance;
      const s = second.distance;
      if (!squaredDistance) {
        if (r === s) candidates.push({ center: concentricCenter(a, b, first, second), locus: "concentric", first, second });
        continue;
      }
      const outer = square(r + s) - squaredDistance;
      const inner = squaredDistance - square(r - s);
      if (outer < 0n || inner < 0n) continue;
      const along = scaled(square(r) - square(s) + squaredDistance);
      const discriminant = outer * inner;
      const half = scaledRoot(discriminant);
      for (const solution of discriminant === 0n ? [1n] : [-1n, 1n]) {
        const across = multiply(half, solution);
        const center = centerFrom(a.origin,
          add(multiply(along, delta.x), multiply(across, -delta.y)),
          add(multiply(along, delta.y), multiply(across, delta.x)), 2n * squaredDistance);
        candidates.push({ center, locus: "isolated", first, second });
      }
    }
  }
  return candidates;
}

export function tangentCircle(first: TangencyPick, second: TangencyPick, radius: number): TangentCircleConstruction {
  if (!Number.isFinite(radius) || radius <= 0) throw new GeometryDomainError("Tangent circle radius must be finite and positive.");
  const a = parseTangentPick(first);
  const b = parseTangentPick(second);
  const r = lattice(radius);
  const swap = a.kind === "circle" && b.kind === "line";
  let candidates: readonly Candidate[];
  if (a.kind === "line") candidates = b.kind === "line" ? linePair(a, b, r) : lineRound(a, b, r);
  else if (b.kind === "line") candidates = lineRound(b, a, r);
  else candidates = roundPair(a, b, r);
  if (!candidates.length) throw new GeometryDomainError("No circle of this radius is tangent to both selected supports. Try a different radius.");

  // The contact score is evaluated on certified bounds of the ideal geometry,
  // before rounding center and contacts into the stored coordinate lattice.
  const scored = candidates.map(candidate => {
    const branchA = swap ? candidate.second : candidate.first;
    const branchB = swap ? candidate.first : candidate.second;
    const contactA = tangentContact(a, candidate.center, a.kind === "circle" && branchA
      ? { factor: branchA.side * a.radius, divisor: BigInt(branchA.offsetSign) * branchA.distance } : undefined);
    const contactB = tangentContact(b, candidate.center, b.kind === "circle" && branchB
      ? { factor: branchB.side * b.radius, divisor: BigInt(branchB.offsetSign) * branchB.distance } : undefined);
    return { ...candidate, contactA, contactB, branchA, branchB, score: add(score(contactA, a.pick), score(contactB, b.pick)) };
  });
  const winner = uniqueTangentWinner(scored);

  // Every branch participated in the interval score comparison. The
  // winner must retain its ideal center and contact geometry on rounding.
  const budget = r >> 27n;
  try {
    const center = realized(winner.center, budget);
    const circle = circleFromRadius(center, radius);
    const centerInt = integerPoint(center);
    const localA = tangentContactBudget(a, r);
    const localB = tangentContactBudget(b, r);
    const contactA = realized(winner.contactA, localA);
    const contactB = realized(winner.contactB, localB);
    if (!verifyTangentContact(a, centerInt, integerPoint(contactA), r, localA, winner.branchA) ||
        !verifyTangentContact(b, centerInt, integerPoint(contactB), r, localB, winner.branchB)) {
      throw new GeometryDomainError(tangentPrecision);
    }
    const contacts = [contactA, contactB] as const;
    return { circle, contacts, locus: winner.locus };
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
    throw new GeometryDomainError(tangentPrecision);
  }
}
