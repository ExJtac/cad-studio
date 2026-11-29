import { GeometryDomainError, lattice } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { circleFromRadius } from "./circle.ts";
import { tangentAlgebra, type RadicalValue } from "./tangent-algebra.ts";
import {
  add, determinant, intervalProduct, integerPoint, minus, multiply, norm, parseTangentPick, ratio, realized,
  realizedValue, root, scaled, score, square, tangentContact, tangentContactBudget, uniqueTangentWinner, verifyTangentContact, work,
  type Center, type IntegerPoint, type Interval, type Source, type TangencyPick, type TangentRoundBranch,
} from "./tangent-support.ts";

type Algebra = ReturnType<typeof tangentAlgebra>;
type Triple<T> = readonly [T, T, T];
type Vector = Triple<RadicalValue>;
type Row = Readonly<{ terms: Vector; total: RadicalValue }>;
type AffineLine = Readonly<{ start: Vector; axis: Vector; divisor: RadicalValue }>;
type ExpressionRoot = Readonly<{ base: RadicalValue; divisor: RadicalValue; radical?: RadicalValue; side?: bigint }>;
type IdealContact = Readonly<{ point: Center; branch?: TangentRoundBranch }>;
type Ideal = Readonly<{ center: Center; radius: Interval; contacts: Triple<IdealContact> }>;
type TangentTriple = Readonly<{ circle: ReturnType<typeof circleFromRadius>; contacts: Triple<Point> }>;

const precision = "Three-object tangent circle cannot retain the solution at available coordinate precision. Move the geometry nearer the origin or choose different supports.";
const nonisolated = "These supports admit a nonisolated family of tangent circles. Choose a different support to resolve the selection.";
const signs = [-1n, 1n] as const;

function cross(a: Vector, b: Vector, f: Algebra): Vector {
  const difference = (i: number, j: number) => f.minus(f.product(a[i], b[j]), f.product(a[j], b[i]));
  return [difference(1, 2), difference(2, 0), difference(0, 1)];
}

function dot(a: Vector, b: Vector, f: Algebra): RadicalValue {
  return a.reduce((value, item, i) => f.plus(value, f.product(item, b[i])), f.integer(0n));
}

function differenceRow(a: Source & { kind: "circle" }, side: bigint, base: bigint, f: Algebra, origin: IntegerPoint): Row {
  const arm = minus(a.origin, origin);
  return {
    terms: [f.integer(2n * arm.x), f.integer(2n * arm.y), f.integer(2n * (side * a.radius - base))],
    total: f.integer(norm(arm) - square(a.radius) + square(base)),
  };
}

function lineRow(a: Source & { kind: "line" }, side: bigint, length: RadicalValue, f: Algebra, origin: IntegerPoint): Row {
  return {
    terms: [f.integer(-a.direction.y), f.integer(a.direction.x), f.scale(length, -side)],
    total: f.integer(determinant(a.direction, minus(a.origin, origin))),
  };
}

function allLines(rows: Triple<Row>, f: Algebra): AffineLine | undefined {
  const [a, b, c] = rows;
  const yz = cross(b.terms, c.terms, f);
  const determinant = dot(a.terms, yz, f);
  // If three signed unit normals are distinct, they cannot be collinear.
  // Equal signed normals give inconsistent rows for distinct supports.
  if (!f.signOf(determinant)) return;
  const zx = cross(c.terms, a.terms, f);
  const xy = cross(a.terms, b.terms, f);
  const item = (i: number) => f.plus(f.plus(f.product(a.total, yz[i]), f.product(b.total, zx[i])), f.product(c.total, xy[i]));
  return { start: [item(0), item(1), item(2)], axis: [f.integer(0n), f.integer(0n), f.integer(0n)], divisor: determinant };
}

function hasConeFamily(row: Row, offset: bigint, f: Algebra): boolean {
  // On the reference cone, u = R + offset and |(x,y)| = |u|.
  // An admissible point with nonzero u exists iff the closed interval
  // c ± hypot(a,b) intersects the open range swept by total/u, u > offset.
  const [a, b, c] = row.terms;
  const total = f.plus(row.total, f.scale(c, offset));
  const lengthSquared = f.plus(f.product(a, a), f.product(b, b));
  const compare = (side: bigint, numerator: RadicalValue, denominator: bigint) => {
    const base = f.minus(f.scale(c, denominator), numerator);
    return f.signOf(lengthSquared) ? f.signWithRoot(base, f.integer(denominator * side), lengthSquared) : f.signOf(base);
  };
  const zero = f.integer(0n);
  const direction = f.signOf(total);
  const lowerSign = compare(-1n, zero, 1n);
  const upperSign = compare(1n, zero, 1n);
  if (!direction) return lowerSign <= 0 && upperSign >= 0;
  if (offset <= 0n && (direction > 0 ? upperSign > 0 : lowerSign < 0)) return true;
  if (offset > 0n) {
    return direction > 0 ? upperSign > 0 && compare(-1n, total, offset) < 0
      : lowerSign < 0 && compare(1n, total, offset) > 0;
  }
  if (offset === 0n) return false;
  const numerator = f.scale(total, -1n);
  return direction > 0 ? compare(-1n, numerator, -offset) < 0 : compare(1n, numerator, -offset) > 0;
}

function mixedLine(a: Row, b: Row, offset: bigint, f: Algebra): AffineLine | undefined {
  const axis = cross(a.terms, b.terms, f);
  // Prefer R as the free coordinate when the actual rank allows it.
  const pivot = [2, 0, 1].find(i => f.signOf(axis[i]));
  if (pivot !== undefined) {
    const i = (pivot + 1) % 3;
    const j = (pivot + 2) % 3;
    const start = [f.integer(0n), f.integer(0n), f.integer(0n)] as [RadicalValue, RadicalValue, RadicalValue];
    start[i] = f.minus(f.product(a.total, b.terms[j]), f.product(b.total, a.terms[j]));
    start[j] = f.minus(f.product(b.total, a.terms[i]), f.product(a.total, b.terms[i]));
    return { start, axis, divisor: axis[pivot] };
  }

  const column = a.terms.findIndex(term => f.signOf(term));
  if (column < 0) {
    if (f.signOf(a.total)) return;
    const rank = b.terms.some(term => f.signOf(term));
    if (rank ? hasConeFamily(b, offset, f) : !f.signOf(b.total)) throw new GeometryDomainError(nonisolated);
    return;
  }
  const inconsistency = f.minus(f.product(a.terms[column], b.total), f.product(b.terms[column], a.total));
  if (!f.signOf(inconsistency) && hasConeFamily(a, offset, f)) throw new GeometryDomainError(nonisolated);
}

function coneRoots(line: AffineLine, offset: bigint, f: Algebra): readonly ExpressionRoot[] {
  const p: Vector = [line.start[0], line.start[1], f.plus(line.start[2], f.scale(line.divisor, offset))];
  const q = line.axis;
  const coneDot = (a: Vector, b: Vector) => f.minus(f.plus(f.product(a[0], b[0]), f.product(a[1], b[1])), f.product(a[2], b[2]));
  const a = coneDot(q, q);
  const b = f.scale(coneDot(p, q), 2n);
  const c = coneDot(p, p);
  if (!f.signOf(a)) {
    if (f.signOf(b)) return [{ base: f.scale(c, -1n), divisor: b }];
    // A line lying on the cone admits a positive radius whenever R varies
    // or its constant value is already positive.
    const hasPositiveRadius = f.signOf(q[2]) !== 0 || f.signOf(line.start[2]) * f.signOf(line.divisor) > 0;
    if (!f.signOf(c) && hasPositiveRadius) throw new GeometryDomainError(nonisolated);
    return [];
  }
  const radical = f.minus(f.product(b, b), f.scale(f.product(a, c), 4n));
  const kind = f.signOf(radical);
  if (kind < 0) return [];
  const base = f.scale(b, -1n);
  const divisor = f.scale(a, 2n);
  return kind === 0 ? [{ base, divisor }] : signs.map(side => ({ base, divisor, radical, side }));
}

function candidate(sources: Triple<Source>, side: Triple<bigint>, origin: IntegerPoint, f: Algebra,
  line: AffineLine, t: ExpressionRoot): Ideal | undefined {
  const divisor = f.product(line.divisor, t.divisor);
  const signDivisor = f.signOf(divisor);
  const coordinate = (i: number, offset = 0n) => {
    const p = f.plus(line.start[i], f.scale(line.divisor, offset));
    const rational = f.plus(f.product(p, t.divisor), f.product(line.axis[i], t.base));
    const coefficient = f.scale(line.axis[i], t.side ?? 0n);
    return { rational, coefficient };
  };
  const coordinateSign = ({ rational, coefficient }: ReturnType<typeof coordinate>) =>
    signDivisor * (t.radical ? f.signWithRoot(rational, coefficient, t.radical) : f.signOf(rational));
  const radius = coordinate(2);
  if (coordinateSign(radius) <= 0) return;

  const offsets = sources.map((source, i) => source.kind === "circle" ? coordinate(2, side[i] * source.radius) : undefined);
  if (offsets.some(offset => offset && !coordinateSign(offset))) return;

  const denominator = f.bounds(divisor);
  const radical = t.radical ? root(multiply(f.bounds(t.radical), work)) : undefined;
  const bounded = ({ rational, coefficient }: ReturnType<typeof coordinate>) => {
    if (!coordinateSign({ rational, coefficient })) return scaled(0n);
    const base = f.bounds(rational);
    const numerator = radical ? add(base, intervalProduct(f.bounds(coefficient), radical)) : base;
    return ratio(numerator, denominator);
  };
  const center = {
    x: add(scaled(origin.x), bounded(coordinate(0))),
    y: add(scaled(origin.y), bounded(coordinate(1))),
  };
  const contact = (i: number) => {
    const source = sources[i];
    const offset = offsets[i];
    const point = tangentContact(source, center, source.kind === "circle" && offset ?
      { factor: side[i] * source.radius, divisor: bounded(offset) } : undefined);
    return { point, branch: offset ? { side: side[i], offsetSign: coordinateSign(offset) } : undefined };
  };
  return { center, radius: bounded(radius), contacts: [contact(0), contact(1), contact(2)] };
}

function orderedOperands(input: Triple<TangencyPick>) {
  const order = (a: IntegerPoint, b: IntegerPoint) => a.x < b.x ? -1 : a.x > b.x ? 1 : a.y < b.y ? -1 : a.y > b.y ? 1 : 0;
  const operands = input.map((item, index) => {
    const source = parseTangentPick(item);
    if (source.kind === "circle" || order(source.direction, { x: 0n, y: 0n }) > 0) return { source, index };
    return {
      source: {
        ...source,
        origin: addPoint(source.origin, source.direction),
        direction: { x: -source.direction.x, y: -source.direction.y },
      }, index,
    };
  });
  for (let i = 0; i < operands.length; i++) {
    const a = operands[i].source;
    for (const { source: b } of operands.slice(0, i)) {
      const same = a.kind === "line" && b.kind === "line"
        ? !determinant(a.direction, b.direction) && !determinant(a.direction, minus(a.origin, b.origin))
        : a.kind === "circle" && b.kind === "circle" && a.radius === b.radius && !order(a.origin, b.origin);
      if (same) throw new GeometryDomainError("Choose three different tangent supports. Two are coincident.");
    }
  }
  return operands.sort(({ source: a }, { source: b }) => {
    if (a.kind !== b.kind) return a.kind === "line" ? -1 : 1;
    const location = order(a.origin, b.origin);
    if (location) return location;
    if (a.kind === "line" && b.kind === "line") return order(a.direction, b.direction);
    if (a.kind === "circle" && b.kind === "circle") return a.radius < b.radius ? -1 : 1;
    return 0;
  });
}

const addPoint = (a: IntegerPoint, b: IntegerPoint): IntegerPoint => ({ x: a.x + b.x, y: a.y + b.y });

function enumerate(sources: Triple<Source>): readonly Ideal[] {
  const squares = sources.flatMap(source => source.kind === "line" ? [source.lengthSquared] : []);
  const f = tangentAlgebra(squares);
  const referenceIndex = squares.length;
  const reference = sources[referenceIndex];
  const origin = reference?.origin ?? sources[0].origin;
  const result: Ideal[] = [];
  for (const a of signs) for (const b of signs) for (const c of signs) {
    const side = [a, b, c] as const;
    if (!reference || reference.kind !== "circle") {
      const rows = sources.map((source, i) => {
        if (source.kind !== "line") throw new Error("Unexpected circle in three-line tangency.");
        return lineRow(source, side[i], f.length(i), f, origin);
      });
      const line = allLines([rows[0], rows[1], rows[2]], f);
      if (line) {
        const isolated = candidate(sources, side, origin, f, line, { base: f.integer(0n), divisor: f.integer(1n) });
        if (isolated) result.push(isolated);
      }
      continue;
    }
    const offset = side[referenceIndex] * reference.radius;
    const rows = sources.flatMap((source, i) => {
      if (i === referenceIndex) return [];
      return source.kind === "line" ? [lineRow(source, side[i], f.length(i), f, origin)] :
        [differenceRow(source, side[i], offset, f, origin)];
    });
    const line = mixedLine(rows[0], rows[1], offset, f);
    if (!line) continue;
    for (const t of coneRoots(line, offset, f)) {
      const isolated = candidate(sources, side, origin, f, line, t);
      if (isolated) result.push(isolated);
    }
  }
  return result;
}

export function threeTangentCircle(first: TangencyPick, second: TangencyPick, third: TangencyPick): TangentTriple {
  const ordered = orderedOperands([first, second, third]);
  const sources = [ordered[0].source, ordered[1].source, ordered[2].source] as const;
  let candidates: readonly Ideal[];
  try {
    candidates = enumerate(sources);
  } catch (error) {
    if (!(error instanceof GeometryDomainError) || error.message === nonisolated) throw error;
    throw new GeometryDomainError(precision);
  }
  if (!candidates.length) throw new GeometryDomainError("No positive-radius circle is tangent to all three selected supports.");
  const winner = uniqueTangentWinner(candidates.map(item => ({
    ...item,
    score: add(add(score(item.contacts[0].point, sources[0].pick), score(item.contacts[1].point, sources[1].pick)),
      score(item.contacts[2].point, sources[2].pick)),
  })));
  try {
    const lowerRadius = winner.radius.lo / work;
    const budget = lowerRadius >> 27n;
    const radius = realizedValue(winner.radius, budget);
    const center = realized(winner.center, budget);
    const circle = circleFromRadius(center, radius);
    const centerInt = integerPoint(center);
    const radiusInt = lattice(radius);
    const contacts = winner.contacts.map((ideal, i) => {
      const source = sources[i];
      const contactBudget = tangentContactBudget(source, lowerRadius);
      const contact = realized(ideal.point, contactBudget);
      if (!verifyTangentContact(source, centerInt, integerPoint(contact), radiusInt, contactBudget, ideal.branch)) {
        throw new GeometryDomainError(precision);
      }
      return contact;
    });
    const original = ordered.map((item, index) => ({ index: item.index, contact: contacts[index] }))
      .sort((a, b) => a.index - b.index);
    return { circle, contacts: [original[0].contact, original[1].contact, original[2].contact] };
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
    throw new GeometryDomainError(precision);
  }
}
