import { GeometryDomainError, encloseLatticeLength, lattice, roundLatticeRatio } from "./analytic.ts";
import { bernsteinCellBounds, bernsteinProduct, bernsteinVariations, commonBernsteinRoot, compareFraction, componentBounds, integerGcd,
  splitBernsteinRootCell, splitExactBezier, squarefreeBernstein, type BernsteinRootCell, type ExactBezierPole,
  type Fraction, sameExactBezierPoint } from "./bernstein.ts";
import type { Point } from "./cad.ts";
import { conicChartPatch, ellipseAngularBounds, ellipseBasis, ellipseCardinalPhases, ellipseConicFrame, ellipseDirections, ellipseTurn,
  type ExactVector, type RationalConicFrame } from "./ellipse-chart.ts";
import { isFullEllipse, type Ellipse } from "./ellipse.ts";
import { enclosedDegreeDirections, trigScale, type Fixed } from "./fixed-trig.ts";

type Patch = readonly ExactBezierPole[];
type Line = Readonly<{ kind: "line"; start: Point; end: Point }>;
export type ExactCircleSupport = Readonly<{ center: ExactVector; denominator: bigint; squaredRadius: bigint }>;
export type EllipseContactSupport = Line | Ellipse | Readonly<{ kind: "circle-support"; circle: ExactCircleSupport }>;

export type ConicContactCell = Readonly<{
  bounds: readonly [Fraction, Fraction]; patch: Patch; original: Patch; polynomial: readonly bigint[]; isolation?: BernsteinRootCell;
}>;
export type EllipseContactCell = ConicContactCell & Readonly<{
  quarter: number; cardinal?: bigint; angularFrame?: Ellipse;
}>;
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

function ellipseChartRay(frame: ReturnType<typeof ellipseBasis>, pole: ExactBezierPole): ExactVector {
  const a2 = dot(frame.major, frame.major);
  const b2 = dot(frame.minor, frame.minor);
  const delta = { x: pole.x - frame.center.x * pole.w, y: pole.y - frame.center.y * pole.w };
  return { x: dot(delta, frame.major) * b2, y: dot(delta, frame.minor) * a2 };
}

function directedRay({ x, y }: ExactVector, quarter: number): ExactVector {
  return quarter === 0 ? { x, y } : quarter === 1 ? { x: y, y: -x }
    : quarter === 2 ? { x: -x, y: -y } : { x: -y, y: x };
}

function angularRayHull(ellipse: Ellipse, cell: ConicContactCell, quarter: number): Fixed | undefined {
  const frame = ellipseBasis(ellipse);
  const rays = cell.patch.map(pole => directedRay(ellipseChartRay(frame, pole), quarter));
  if (rays.some(ray => ray.x < 0n || ray.y < 0n || !ray.x && !ray.y)) return;
  const bounds = rays.map(ray => {
    const gcd = integerGcd(ray.x, ray.y);
    const x = ray.x / gcd;
    const y = ray.y / gcd;
    const [a, b] = encloseLatticeLength(x * x + y * y, 1n, trigScale);
    const lo = { n: y * trigScale, d: b + x * trigScale };
    const hi = { n: y * trigScale, d: a + x * trigScale };
    return ellipseAngularBounds(quarter, 0n, lo, hi);
  });
  return bounds.reduce(([lo, hi], [a, b]) => [a < lo ? a : lo, b > hi ? b : hi]);
}

/** Supplies an original ellipse station enclosure for a contact parameterized by its cutter. */
export function ellipseContactFromOtherChart(ellipse: Ellipse, cell: ConicContactCell): EllipseContactCell | undefined {
  const frame = ellipseBasis(ellipse);
  const x = contactLinearSign(cell, pole => ellipseChartRay(frame, pole).x);
  const y = contactLinearSign(cell, pole => ellipseChartRay(frame, pole).y);
  if (x === undefined || y === undefined || x === 0 && y === 0) return;
  if (x === 0 || y === 0) {
    const quarter = y === 0 ? x > 0 ? 0 : 2 : y > 0 ? 1 : 3;
    return { ...cell, quarter, cardinal: ellipseCardinalPhases[quarter], angularFrame: ellipse };
  }
  const quarter = y > 0 ? x > 0 ? 0 : 1 : x < 0 ? 2 : 3;
  if (angularRayHull(ellipse, cell, quarter)) return { ...cell, quarter, angularFrame: ellipse };
}

export function ellipseContactAngle(cell: EllipseContactCell): Fixed {
  if (cell.cardinal !== undefined) return [cell.cardinal * trigScale / unit, cell.cardinal * trigScale / unit];
  return cell.angularFrame ? angularRayHull(cell.angularFrame, cell, cell.quarter)!
    : ellipseAngularBounds(cell.quarter, 0n, ...cell.bounds);
}

export function contactPoint(cell: ConicContactCell): Point | undefined {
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

export function contactMidpoint(cell: ConicContactCell): ExactBezierPole {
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
  const budget = { remaining: 8192 };
  for (let quarter = 0; quarter < 4; quarter++) {
    const patch = conicChartPatch(frame, quarter);
    const result = patchSupportContacts(patch, contactPolynomial(support, patch), (cell, start, end) => end ? null : consume({
      ...cell, quarter, ...(start ? { cardinal: ellipseCardinalPhases[quarter] } : {}),
    }), budget);
    if (result === "coincident") return result;
    contacts.push(...result);
  }
  return contacts;
}

export const conicIntersectionPrecision =
  "The boundary intersection cannot be resolved at available precision. Move the geometry nearer the origin or choose a different boundary.";

export function patchSupportContacts<T>(
  patch: Patch, equation: readonly bigint[],
  consume: (cell: ConicContactCell, start: boolean, end: boolean) => T | null | undefined,
  budget = { remaining: 8192 },
): readonly T[] | "coincident" {
  if (equation.every(value => value === 0n)) return "coincident";
  const polynomial = bernsteinVariations(equation) > 1 ? squarefreeBernstein(equation) : equation;
  const info = { original: patch, polynomial };
  const contacts: T[] = [];
  const exact = (pole: ExactBezierPole, at: Fraction, start = false, end = false) => {
    const result = consume({ ...info, bounds: [at, at], patch: [pole] }, start, end);
    if (result === undefined) throw new GeometryDomainError(conicIntersectionPrecision);
    if (result !== null) contacts.push(result);
  };
  if (polynomial[0] === 0n) exact(patch[0], { n: 0n, d: 1n }, true);
  const visit = (cell: BernsteinRootCell) => {
    const variations = bernsteinVariations(cell.polynomial);
    if (!variations) return;
    if (--budget.remaining < 0) {
      throw new GeometryDomainError("The boundary intersections exceeded the isolation budget. Choose fewer or simpler boundaries.");
    }
    if (variations === 1) {
      const result = consume({ ...info, bounds: bernsteinCellBounds(cell.part, cell.depth), patch: cell.patch, isolation: cell }, false, false);
      if (result !== undefined) {
        if (result !== null) contacts.push(result);
        return;
      }
    }
    if (cell.depth >= 1152) throw new GeometryDomainError(conicIntersectionPrecision);
    const [left, right] = splitBernsteinRootCell(cell);
    visit(left);
    if (left.polynomial.at(-1) === 0n) exact(left.patch.at(-1)!, bernsteinCellBounds(left.part, left.depth)[1]);
    visit(right);
  };
  visit({ part: 0n, depth: 0, polynomial, patch });
  if (polynomial.at(-1) === 0n) exact(patch.at(-1)!, { n: 1n, d: 1n }, false, true);
  return contacts;
}

/** Refines a known single root without reinterpreting either source boundary. */
export function refineConicContact<T extends ConicContactCell>(contact: T): T {
  const cell = contact.isolation;
  if (!cell) return contact;
  if (cell.depth >= 1152) throw new GeometryDomainError(conicIntersectionPrecision);
  const [left, right] = splitBernsteinRootCell(cell);
  if (left.polynomial.at(-1) === 0n) {
    const at = bernsteinCellBounds(left.part, left.depth)[1];
    return { ...contact, isolation: undefined, bounds: [at, at], patch: [left.patch.at(-1)!] };
  }
  const next = bernsteinVariations(left.polynomial) === 1 ? left : right;
  return { ...contact, isolation: next, bounds: bernsteinCellBounds(next.part, next.depth), patch: next.patch };
}

export type ContactSide = -1 | 0 | 1 | undefined;
export type ContactAdmission = "inside" | "outside" | "unresolved";

function controlSign(patch: Patch, linear: (pole: ExactBezierPole) => bigint): ContactSide {
  const values = patch.map(linear);
  if (values.every(value => value >= 0n)) return values.every(value => value === 0n) ? 0 : 1;
  if (values.every(value => value <= 0n)) return -1;
}

export function contactLinearSign(cell: ConicContactCell, linear: (pole: ExactBezierPole) => bigint): ContactSide {
  const side = controlSign(cell.patch, linear);
  if (side !== undefined) return side;
  if (cell.polynomial.length && commonBernsteinRoot(cell.polynomial, cell.original.map(linear), ...cell.bounds)) return 0;
}

type ComplexControls = Readonly<{ real: readonly bigint[]; imaginary: readonly bigint[] }>;
const magnitude = (n: bigint) => n < 0n ? -n : n;
const wedge = (a: ExactVector, b: ExactVector) => a.x * b.y - a.y * b.x;

function primitiveComplex(real: readonly bigint[], imaginary: readonly bigint[]): ComplexControls {
  const divisor = [...real, ...imaginary].reduce((g, value) => g === 1n ? g : integerGcd(g, value), 0n);
  return divisor > 1n ? { real: real.map(n => n / divisor), imaginary: imaginary.map(n => n / divisor) } : { real, imaginary };
}

function multiplyComplex(a: ComplexControls, b: ComplexControls): ComplexControls {
  const x = bernsteinProduct(a.real, b.real);
  const y = bernsteinProduct(a.imaginary, b.imaginary);
  const first = bernsteinProduct(a.real, b.imaginary);
  const second = bernsteinProduct(a.imaginary, b.real);
  return primitiveComplex(x.map((n, i) => n - y[i]), first.map((n, i) => n + second[i]));
}

/** Sign relative to an original degree-defined circular endpoint ray. */
export function circularDegreeSide(
  cell: ConicContactCell, phase: bigint, relative: (pole: ExactBezierPole) => ExactVector,
): ContactSide {
  const { cos, sin } = enclosedDegreeDirections(phase, unit);
  const axes = cos.flatMap(x => sin.map(y => ({ x, y })));
  if (cos[0] === cos[1] && sin[0] === sin[1]) return contactLinearSign(cell, p => wedge(axes[0], relative(p)));
  const signs = axes.map(axis => controlSign(cell.patch, p => wedge(axis, relative(p))));
  if (signs.every(side => side === signs[0]) && signs[0] !== undefined) return signs[0];

  const turn = 360n * unit;
  const order = turn / integerGcd(turn, phase);
  // A contact is algebraic of degree <=4. Its unit complex direction
  // lies in that real field extended by i, so a root-of-unity direction
  // can coincide only if phi(lcm(order,4)) <= 8.
  if (![4n, 8n, 12n, 16n, 20n, 24n].some(possible => possible % order === 0n)) return;
  const power = order % 2n === 0n ? order / 2n : order;
  const alignment = axes.flatMap(axis => cell.patch.map(pole => {
    const ray = relative(pole);
    const along = dot(axis, ray);
    return along !== 0n && magnitude(wedge(axis, ray)) * (2n * power) < magnitude(along)
      ? along > 0n ? 1 : -1
      : 0;
  }));
  if (!alignment[0] || !alignment.every(side => side === alignment[0])) return;
  // Within this cone, Im(z^power)=0 can name only the endpoint ray or
  // its opposite. Exact common-root identity admits that zero sign.
  const rays = cell.original.map(relative);
  let base = primitiveComplex(rays.map(ray => ray.x), rays.map(ray => ray.y));
  let result: ComplexControls = { real: [1n], imaginary: [0n] };
  for (let exponent = power; exponent > 0n; exponent >>= 1n) {
    if (exponent & 1n) result = multiplyComplex(result, base);
    if (exponent > 1n) base = multiplyComplex(base, base);
  }
  if (cell.polynomial.length && commonBernsteinRoot(cell.polynomial, result.imaginary, ...cell.bounds)) return 0;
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

/** Uses original phases when coincident supports also share their parameter frame. */
export function coincidentEllipseDomain(
  target: Ellipse, boundary: Ellipse, exterior: boolean,
): "overlap" | "disjoint" | "touch" | "unresolved" {
  if (target.majorAxis.x !== boundary.majorAxis.x || target.majorAxis.y !== boundary.majorAxis.y) {
    return angularDomainRelation(ellipseAngularDomain(target, exterior), ellipseAngularDomain(boundary));
  }
  const start = lattice(target.startParameter);
  const end = start + lattice(target.sweepParameter);
  const [a, b] = exterior ? [end, start + ellipseTurn] : [start, end];
  const first = lattice(boundary.startParameter);
  const last = first + lattice(boundary.sweepParameter);
  let touches = false;
  for (const lap of [-ellipseTurn, 0n, ellipseTurn]) {
    const low = a > first + lap ? a : first + lap;
    const high = b < last + lap ? b : last + lap;
    if (low < high) return "overlap";
    if (low === high) touches = true;
  }
  return touches ? "touch" : "disjoint";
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
  if (a.angularFrame || b.angularFrame) {
    return a.patch.length === 1 && b.patch.length === 1 && sameExactBezierPoint(a.patch[0], b.patch[0]);
  }
  return sameContactRoot(a, b);
}

export function sameContactRoot(a: ConicContactCell, b: ConicContactCell): boolean {
  const [a0, a1] = a.bounds;
  const [b0, b1] = b.bounds;
  if (compareFraction(a0, a1) === 0n && compareFraction(b0, b1) === 0n) return compareFraction(a0, b0) === 0n;
  const low = compareFraction(a0, b0) >= 0n ? a0 : b0;
  const high = compareFraction(a1, b1) <= 0n ? a1 : b1;
  if (compareFraction(a1, b0) <= 0n || compareFraction(b1, a0) <= 0n) return false;
  return commonBernsteinRoot(a.polynomial, b.polynomial, low, high);
}
