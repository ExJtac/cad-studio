import { finite, floorSquareRoot, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { circleFromRadius } from "./circle.ts";

export type TangentCircleSource = Extract<Shape, { kind: "line" | "circle" }>;
export type TangencyPick = Readonly<{ source: TangentCircleSource; pick: Point }>;
type Locus = "isolated" | "parallel" | "concentric";
type TangentCircleConstruction = Readonly<{
  circle: Extract<TangentCircleSource, { kind: "circle" }>;
  contacts: readonly [Point, Point];
  locus: Locus;
}>;
type IntegerPoint = Readonly<{ x: bigint; y: bigint }>;
type Line = Readonly<{ kind: "line"; origin: IntegerPoint; direction: IntegerPoint; lengthSquared: bigint; pick: IntegerPoint }>;
type Round = Readonly<{ kind: "circle"; origin: IntegerPoint; radius: bigint; pick: IntegerPoint }>;
type Source = Line | Round;
type RoundLocus = Readonly<{ distance: bigint; contactSign: bigint }>;
type Interval = Readonly<{ lo: bigint; hi: bigint }>;
type Center = Readonly<{ x: Interval; y: Interval }>;
type Candidate = Readonly<{ center: Center; locus: Locus; first?: RoundLocus; second?: RoundLocus }>;

const precision = "Tangent circle cannot retain its center or contacts at available coordinate precision. Try a different radius or move the geometry nearer the origin.";
const ambiguous = "More than one tangent circle is equally close at available precision. Pick closer to the intended tangent contacts.";
// Bounds enact construction arithmetic below the binary64 coordinate lattice.
// Topology uses the original integers, never the rounded bounds.
const work = 1n << 128n;
const square = (value: bigint) => value * value;
const norm = ({ x, y }: IntegerPoint) => square(x) + square(y);
const minus = (a: IntegerPoint, b: IntegerPoint): IntegerPoint => ({ x: a.x - b.x, y: a.y - b.y });
const determinant = (a: IntegerPoint, b: IntegerPoint) => a.x * b.y - a.y * b.x;
const dot = (a: IntegerPoint, b: IntegerPoint) => a.x * b.x + a.y * b.y;
const sign = (n: bigint) => n < 0n ? -1 : n > 0n ? 1 : 0;
const integerPoint = (p: Point): IntegerPoint => ({ x: lattice(finite(p.x)), y: lattice(finite(p.y)) });
const exact = (value: bigint): Interval => ({ lo: value, hi: value });
const add = (a: Interval, b: Interval): Interval => ({ lo: a.lo + b.lo, hi: a.hi + b.hi });
const multiply = (a: Interval, n: bigint): Interval =>
  n < 0n ? { lo: a.hi * n, hi: a.lo * n } : { lo: a.lo * n, hi: a.hi * n };

function divide(a: Interval, denominator: bigint): Interval {
  if (denominator < 0n) return divide(multiply(a, -1n), -denominator);
  const lo = a.lo / denominator - (a.lo % denominator < 0n ? 1n : 0n);
  const hi = a.hi / denominator + (a.hi % denominator > 0n ? 1n : 0n);
  return { lo, hi };
}

function squareBounds(a: Interval): Interval {
  if (a.lo >= 0n) return { lo: square(a.lo), hi: square(a.hi) };
  if (a.hi <= 0n) return { lo: square(a.hi), hi: square(a.lo) };
  return { lo: 0n, hi: square(a.lo) > square(a.hi) ? square(a.lo) : square(a.hi) };
}

function root(a: Interval): Interval {
  if (a.hi < 0n) throw new GeometryDomainError(precision);
  const lo = floorSquareRoot(a.lo > 0n ? a.lo : 0n);
  const hi = floorSquareRoot(a.hi);
  return { lo, hi: square(hi) === a.hi ? hi : hi + 1n };
}

const scaled = (n: bigint) => exact(n * work);
const scaledRoot = (n: bigint) => root(scaled(n * work));

function centerFrom(origin: IntegerPoint, dx: Interval, dy: Interval, divisor: bigint): Center {
  return { x: add(scaled(origin.x), divide(dx, divisor)), y: add(scaled(origin.y), divide(dy, divisor)) };
}

function parse({ source, pick }: TangencyPick): Source {
  const point = integerPoint(pick);
  if (source.kind === "line") {
    const origin = integerPoint(source.start);
    const direction = minus(integerPoint(source.end), origin);
    const lengthSquared = norm(direction);
    if (!lengthSquared) throw new GeometryDomainError("Tangent circle needs a nonzero source line.");
    return { kind: "line", origin, direction, lengthSquared, pick: point };
  }
  if (source.kind === "circle" && Number.isFinite(source.radius) && source.radius > 0) {
    return { kind: "circle", origin: integerPoint(source.center), radius: lattice(source.radius), pick: point };
  }
  throw new GeometryDomainError("Tangent circle needs a standalone line or a circle with a positive radius.");
}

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
  const outside = { distance: source.radius + radius, contactSign: 1n };
  const difference = source.radius - radius;
  if (!difference) return [outside]; // A coincident circle has no isolated contact.
  return [outside, { distance: difference > 0n ? difference : -difference, contactSign: BigInt(sign(difference)) }];
}

// Exact sign of a + b*sqrt(n), including repeated roots.
function radicalSign(a: bigint, b: bigint, n: bigint): number {
  if (!a || !b || sign(a) === sign(b)) return sign(a || b);
  return sign(a) * sign(square(a) - square(b) * n);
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
  const r = a.radius * first.contactSign;
  const s = b.radius * second.contactSign;
  const direction = { x: r * p.x + s * q.x, y: r * p.y + s * q.y };
  const squaredLength = norm(direction);
  if (!squaredLength) throw new GeometryDomainError(ambiguous);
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

function contact(source: Source, center: Center, branch: RoundLocus | undefined): Center {
  const x = add(center.x, scaled(-source.origin.x));
  const y = add(center.y, scaled(-source.origin.y));
  if (source.kind === "line") {
    const d = source.direction;
    const along = add(multiply(x, d.x), multiply(y, d.y));
    return centerFrom(source.origin, multiply(along, d.x), multiply(along, d.y), source.lengthSquared);
  }
  if (!branch) throw new Error("Missing circular tangency branch.");
  const factor = branch.contactSign * source.radius;
  return centerFrom(source.origin, multiply(x, factor), multiply(y, factor), branch.distance);
}

function realized(point: Center, budget: bigint): Point {
  const rounded = (extent: Interval) => {
    const value = roundLatticeRatio(extent.lo + extent.hi, 2n * work);
    const actual = lattice(value) * work;
    if (actual - extent.lo > budget * work || extent.hi - actual > budget * work) throw new GeometryDomainError(precision);
    return value;
  };
  return { x: rounded(point.x), y: rounded(point.y) };
}

function score(point: Center, pick: IntegerPoint): Interval {
  return add(squareBounds(add(point.x, scaled(-pick.x))), squareBounds(add(point.y, scaled(-pick.y))));
}

export function tangentCircle(first: TangencyPick, second: TangencyPick, radius: number): TangentCircleConstruction {
  if (!Number.isFinite(radius) || radius <= 0) throw new GeometryDomainError("Tangent circle radius must be finite and positive.");
  const a = parse(first);
  const b = parse(second);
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
    const contactA = contact(a, candidate.center, swap ? candidate.second : candidate.first);
    const contactB = contact(b, candidate.center, swap ? candidate.first : candidate.second);
    return { ...candidate, contactA, contactB, score: add(score(contactA, a.pick), score(contactB, b.pick)) };
  });
  const winner = scored.find(candidate => scored.every(other => other === candidate || candidate.score.hi < other.score.lo));
  if (!winner) throw new GeometryDomainError(ambiguous);

  // Every branch participated in the interval score comparison. The
  // winner must retain its ideal center and contact geometry on rounding.
  const budget = r >> 27n;
  try {
    const center = realized(winner.center, budget);
    const contacts = [realized(winner.contactA, budget), realized(winner.contactB, budget)] as const;
    const circle = circleFromRadius(center, radius);
    return { circle, contacts, locus: winner.locus };
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
    throw new GeometryDomainError(precision);
  }
}
