import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { bernsteinCellBounds, bernsteinProduct, bernsteinVariations, commonBernsteinRoot, compareFraction, componentBounds, integerGcd,
  splitBernsteinRootCell, splitExactBezier, squarefreeBernstein, type BernsteinRootCell, type ExactBezierPole,
  type Fraction } from "./bernstein.ts";
import type { Point } from "./cad.ts";
import { conicChartPatch, ellipseAngularBounds, ellipseBasis, ellipseCardinalPhases, ellipseConicFrame, ellipseDirections,
  type ExactVector, type RationalConicFrame } from "./ellipse-chart.ts";
import { isFullEllipse, type Ellipse } from "./ellipse.ts";
import { trigScale, type Fixed } from "./fixed-trig.ts";

type Patch = readonly ExactBezierPole[];
type Line = Readonly<{ kind: "line"; start: Point; end: Point }>;
export type ExactCircleSupport = Readonly<{ center: ExactVector; denominator: bigint; squaredRadius: bigint }>;
export type EllipseContactSupport = Line | Ellipse | Readonly<{ kind: "circle-support"; circle: ExactCircleSupport }>;

export type ConicContactCell = Readonly<{
  bounds: readonly [Fraction, Fraction]; patch: Patch; original: Patch; polynomial: readonly bigint[];
}>;
export type EllipseContactCell = ConicContactCell & Readonly<{ quarter: number; cardinal?: bigint }>;
export const ellipseIntersectionPrecision =
  "The elliptical boundary intersection cannot be resolved at available precision. Move the geometry nearer the origin or choose a different boundary.";
const unit = lattice(1);
const dot = (a: ExactVector, b: ExactVector) => a.x * b.x + a.y * b.y;

function primitive(values: readonly bigint[]): readonly bigint[] {
  const divisor = values.reduce((gcd, value) => gcd === 1n ? gcd : integerGcd(gcd, value), 0n);
  return divisor > 1n ? values.map(value => value / divisor) : values;
}

export function contactPolynomial(support: EllipseContactSupport, patch: Patch): readonly bigint[] {
  if (support.kind === "line") {
    const sx = lattice(support.start.x);
    const sy = lattice(support.start.y);
    const dx = lattice(support.end.x) - sx;
    const dy = lattice(support.end.y) - sy;
    return primitive(patch.map(p => dx * (p.y - sy * p.w) - dy * (p.x - sx * p.w)));
  }
  const weightSquared = bernsteinProduct(patch.map(p => p.w), patch.map(p => p.w));
  if (support.kind === "circle-support") {
    const { center, denominator, squaredRadius } = support.circle;
    const x = patch.map(p => p.x * denominator - center.x * p.w);
    const y = patch.map(p => p.y * denominator - center.y * p.w);
    const x2 = bernsteinProduct(x, x);
    const y2 = bernsteinProduct(y, y);
    return primitive(x2.map((value, index) => value + y2[index] - squaredRadius * weightSquared[index]));
  }
  const frame = ellipseBasis(support);
  const a2 = dot(frame.major, frame.major);
  const b2 = dot(frame.minor, frame.minor);
  const local = patch.map(p => ({ x: p.x - frame.center.x * p.w, y: p.y - frame.center.y * p.w }));
  const u = local.map(v => dot(v, frame.major) * unit);
  const v = local.map(v => dot(v, frame.minor) * unit);
  const u2 = bernsteinProduct(u, u);
  const v2 = bernsteinProduct(v, v);
  return primitive(u2.map((value, index) => value * b2 ** 2n + v2[index] * a2 ** 2n - weightSquared[index] * a2 ** 2n * b2 ** 2n));
}

export function ellipseContactAngle(cell: EllipseContactCell): Fixed {
  return cell.cardinal === undefined ? ellipseAngularBounds(cell.quarter, 0n, ...cell.bounds)
    : [cell.cardinal * trigScale / unit, cell.cardinal * trigScale / unit];
}

export function ellipseContactPoint(cell: EllipseContactCell): Point | undefined {
  const coordinate = (axis: "x" | "y") => {
    const [a, b] = componentBounds(cell.patch, axis);
    const low = roundLatticeRatio(a.n, a.d);
    const high = roundLatticeRatio(b.n, b.d);
    if (low === high && Number.isFinite(low)) return low;
    if (a.n <= 0n && b.n >= 0n && contactLinearSign(cell, pole => pole[axis]) === 0) return 0;
  };
  const x = coordinate("x");
  const y = coordinate("y");
  if (x !== undefined && y !== undefined) return { x, y };
}

export function ellipseContactMidpoint(cell: EllipseContactCell): ExactBezierPole {
  return cell.patch.length === 1 ? cell.patch[0] : splitExactBezier(cell.patch)[0].at(-1)!;
}

/** Undefined requests more isolation. Null excludes a contact with a proof. */
export function ellipseSupportContacts<T>(
  ellipse: Ellipse, support: EllipseContactSupport, consume: (cell: EllipseContactCell) => T | null | undefined,
): readonly T[] | "coincident" {
  return conicSupportContacts(ellipseConicFrame(ellipse), support, consume);
}

export function conicSupportContacts<T>(
  frame: RationalConicFrame, support: EllipseContactSupport, consume: (cell: EllipseContactCell) => T | null | undefined,
): readonly T[] | "coincident" {
  const contacts: T[] = [];
  let work = 0;
  for (let quarter = 0; quarter < 4; quarter++) {
    const patch = conicChartPatch(frame, quarter);
    const equation = contactPolynomial(support, patch);
    if (equation.every(value => value === 0n)) return "coincident";
    const polynomial = squarefreeBernstein(equation);
    const info = { quarter, original: patch, polynomial };
    const exact = (pole: ExactBezierPole, at: Fraction, cardinal?: bigint) => {
      const result = consume({ ...info, bounds: [at, at], patch: [pole], cardinal });
      if (result === undefined) throw new GeometryDomainError(ellipseIntersectionPrecision);
      if (result !== null) contacts.push(result);
    };
    if (polynomial[0] === 0n) exact(patch[0], { n: 0n, d: 1n }, ellipseCardinalPhases[quarter]);
    const visit = (cell: BernsteinRootCell) => {
      const variations = bernsteinVariations(cell.polynomial);
      if (!variations) return;
      if (++work > 8192) {
        throw new GeometryDomainError("The elliptical intersections exceeded the isolation budget. Choose fewer or simpler boundaries.");
      }
      if (variations === 1) {
        const result = consume({ ...info, bounds: bernsteinCellBounds(cell.part, cell.depth), patch: cell.patch });
        if (result !== undefined) {
          if (result !== null) contacts.push(result);
          return;
        }
      }
      if (cell.depth >= 1152) throw new GeometryDomainError(ellipseIntersectionPrecision);
      const [left, right] = splitBernsteinRootCell(cell);
      visit(left);
      if (left.polynomial.at(-1) === 0n) exact(left.patch.at(-1)!, bernsteinCellBounds(left.part, left.depth)[1]);
      visit(right);
    };
    visit({ part: 0n, depth: 0, polynomial, patch });
  }
  return contacts;
}

export type ContactSide = -1 | 0 | 1 | undefined;
export type ContactAdmission = "inside" | "outside" | "unresolved";

export function contactLinearSign(cell: ConicContactCell, linear: (pole: ExactBezierPole) => bigint): ContactSide {
  const values = cell.patch.map(linear);
  if (values.every(value => value >= 0n)) return values.every(value => value === 0n) ? 0 : 1;
  if (values.every(value => value <= 0n)) return -1;
  if (commonBernsteinRoot(cell.polynomial, cell.original.map(linear), ...cell.bounds)) return 0;
}

export function contactWedge(major: boolean, first: ContactSide, last: ContactSide): ContactAdmission {
  if (major) {
    if ((first !== undefined && first >= 0) || (last !== undefined && last >= 0)) return "inside";
    return first === -1 && last === -1 ? "outside" : "unresolved";
  }
  if (first === -1 || last === -1) return "outside";
  return first !== undefined && last !== undefined ? "inside" : "unresolved";
}

export function ellipseFiniteAdmission(ellipse: Ellipse, cell: ConicContactCell): ContactAdmission {
  if (isFullEllipse(ellipse)) return "inside";
  const frame = ellipseBasis(ellipse);
  const a2 = dot(frame.major, frame.major);
  const b2 = dot(frame.minor, frame.minor);
  const ray = (pole: ExactBezierPole) => {
    const offset = { x: pole.x - frame.center.x * pole.w, y: pole.y - frame.center.y * pole.w };
    return { x: dot(offset, frame.major) * b2, y: dot(offset, frame.minor) * a2 };
  };
  const start = lattice(ellipse.startParameter);
  const sweep = lattice(ellipse.sweepParameter);
  const test = (phase: bigint, sign: bigint): ContactSide => {
    const { cos, sin } = ellipseDirections(phase);
    const sides = cos.flatMap(c => sin.map(s => contactLinearSign(cell, pole => {
      const uv = ray(pole);
      return sign * (c * uv.y - s * uv.x);
    })));
    return sides.every(side => side === sides[0]) ? sides[0] : undefined;
  };
  return contactWedge(ellipse.sweepParameter > Math.PI, test(start, 1n), test(start + sweep, -1n));
}

export type AngularDomain = Readonly<{
  start: readonly ExactVector[]; end: readonly ExactVector[]; major: boolean; full: boolean;
}>;

export function ellipseAngularDomain(ellipse: Ellipse, exterior = false): AngularDomain {
  const frame = ellipseBasis(ellipse);
  const start = lattice(ellipse.startParameter);
  const end = start + lattice(ellipse.sweepParameter);
  const rays = (phase: bigint) => {
    const { cos, sin } = ellipseDirections(phase);
    return cos.flatMap(c => sin.map(s => ({
      x: c * frame.major.x + s * frame.minor.x, y: c * frame.major.y + s * frame.minor.y,
    })));
  };
  return { start: rays(exterior ? end : start), end: rays(exterior ? start : end),
    major: exterior ? ellipse.sweepParameter < Math.PI : ellipse.sweepParameter > Math.PI, full: !exterior && isFullEllipse(ellipse) };
}

export function angularDomainRelation(a: AngularDomain, b: AngularDomain): "overlap" | "disjoint" | "touch" | "unresolved" {
  if (a.full || b.full) return "overlap";
  const sign = (u: readonly ExactVector[], v: readonly ExactVector[], dotProduct = false): ContactSide => {
    const sides = u.flatMap(x => v.map(y => {
      const value = dotProduct ? dot(x, y) : x.x * y.y - x.y * y.x;
      return value > 0n ? 1 : value < 0n ? -1 : 0;
    }));
    return sides.every(side => side === sides[0]) ? sides[0] : undefined;
  };
  const equal = (u: readonly ExactVector[], v: readonly ExactVector[]) =>
    sign(u, v) === 0 && sign(u, v, true) === 1;
  if (equal(a.start, b.start) && equal(a.end, b.end)) return "overlap";
  const interior = (rays: readonly ExactVector[], domain: AngularDomain): boolean | undefined => {
    if (equal(rays, domain.start) || equal(rays, domain.end)) return false;
    const first = sign(domain.start, rays);
    const last = sign(rays, domain.end);
    const state = contactWedge(domain.major, first, last);
    return state === "unresolved" ? undefined : state === "inside";
  };
  const memberships = [interior(a.start, b), interior(a.end, b), interior(b.start, a), interior(b.end, a)];
  if (memberships.some(item => item === true)) return "overlap";
  if (memberships.some(item => item === undefined)) return "unresolved";
  return equal(a.start, b.end) || equal(a.end, b.start) ? "touch" : "disjoint";
}

export function sameConicContact(a: EllipseContactCell, b: EllipseContactCell): boolean {
  if (a.cardinal !== undefined && b.cardinal !== undefined) return a.cardinal === b.cardinal;
  if (a.quarter !== b.quarter) return false;
  const [a0, a1] = a.bounds;
  const [b0, b1] = b.bounds;
  if (compareFraction(a0, a1) === 0n && compareFraction(b0, b1) === 0n) return compareFraction(a0, b0) === 0n;
  const low = compareFraction(a0, b0) >= 0n ? a0 : b0;
  const high = compareFraction(a1, b1) <= 0n ? a1 : b1;
  if (compareFraction(a1, b0) <= 0n || compareFraction(b1, a0) <= 0n) return false;
  return commonBernsteinRoot(a.polynomial, b.polynomial, low, high);
}
