import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { compareFraction, exactBezierPointAt, rationalContactFidelity, sameExactBezierPoint,
  type Fraction, type PolynomialWork } from "./bernstein.ts";
import { conicIntersectionPrecision, contactPoint, contactPolynomial, patchSupportContacts, refineConicContact,
  sameContactRoot, type ConicContactCell, type EllipseContactSupport } from "./ellipse-contacts.ts";
import { exactSplineBezierPatch, splineSpans, type Spline, type SplineSpan } from "./spline.ts";
import { splineStationWitness, type SplineStation } from "./spline-projection.ts";

export type SplineContact = {
  span: SplineSpan;
  cell: ConicContactCell;
  side: "left" | "right" | "interior";
  paired?: readonly Readonly<{ boundary: Spline; span: SplineSpan; kind: "root" | "constant"; bounds: readonly [Fraction, Fraction] }>[];
};

export function splineSupportContacts<T>(
  spline: Spline, support: EllipseContactSupport,
  consume: (contact: SplineContact) => T | null | undefined,
  coincident: (span: SplineSpan, patch: ConicContactCell["patch"]) => readonly T[],
  includeSpan = (_span: SplineSpan) => true,
): readonly T[] {
  const result: T[] = [];
  const budget = { remaining: 8192 };
  for (const span of splineSpans(spline)) {
    if (!includeSpan(span)) continue;
    const patch = exactSplineBezierPatch(spline, span);
    const equation = contactPolynomial(support, patch);
    const contacts = patchSupportContacts(patch, equation, (cell, start, end) =>
      consume({ cell, span, side: start ? "right" : end ? "left" : "interior" }), budget);
    if (contacts === "coincident") result.push(...coincident(span, patch));
    else result.push(...contacts);
  }
  return result;
}

export function splineContactParameter(span: SplineSpan, t: Fraction): Fraction {
  const a = lattice(span.start);
  const b = lattice(span.end);
  return { n: a * t.d + (b - a) * t.n, d: t.d };
}

function adjacentStation(a: SplineContact, b: SplineContact): boolean {
  return a.side === "left" && b.side === "right" && a.span.end === b.span.start &&
    sameExactBezierPoint(a.cell.patch[0], b.cell.patch[0]);
}

export function compareSplineContacts(a: SplineContact, b: SplineContact, work?: PolynomialWork): number {
  if (a === b || adjacentStation(a, b) || adjacentStation(b, a)) return 0;
  if (a.span.index !== b.span.index) return a.span.index - b.span.index;
  for (;;) {
    if (sameContactRoot(a.cell, b.cell, work)) return 0;
    if (compareFraction(a.cell.bounds[1], b.cell.bounds[0]) <= 0n) return -1;
    if (compareFraction(b.cell.bounds[1], a.cell.bounds[0]) <= 0n) return 1;
    if (!a.cell.isolation && !b.cell.isolation) throw new GeometryDomainError(conicIntersectionPrecision);
    work?.(a.cell.polynomial, b.cell.polynomial);
    if (a.cell.isolation) a.cell = refineConicContact(a.cell);
    if (b.cell.isolation) b.cell = refineConicContact(b.cell);
  }
}

export function mergeSplineContacts(contacts: readonly SplineContact[], work?: PolynomialWork): SplineContact[] {
  const ordered = [...contacts].sort((a, b) => compareSplineContacts(a, b, work));
  const result: SplineContact[] = [];
  for (const contact of ordered) {
    const previous = result.at(-1);
    if (!previous || compareSplineContacts(previous, contact, work) !== 0) {
      result.push(contact);
    } else if (contact.paired?.length) {
      previous.paired = [...(previous.paired ?? []), ...contact.paired];
    }
  }
  return result;
}

/** Equal or unresolved at native parameter precision must not pick a side. */
export function compareSplineContactToPick(spline: Spline, contact: SplineContact, picked: SplineStation): number {
  const witness = splineStationWitness(picked);
  if (contact.span.index !== picked.span.index) {
    if (contact.side === "left" && picked.side === "right" && contact.span.end === picked.span.start &&
        sameExactBezierPoint(contact.cell.patch[0], exactSplineBezierPatch(spline, picked.span)[0])) return 0;
    return contact.span.index - picked.span.index;
  }
  for (;;) {
    const a = splineContactParameter(contact.span, contact.cell.bounds[0]);
    const b = splineContactParameter(contact.span, contact.cell.bounds[1]);
    const u = roundLatticeRatio(a.n, a.d);
    const v = roundLatticeRatio(b.n, b.d);
    if (u === v && u === picked.parameter) return 0;
    if (compareFraction(b, witness.left) < 0n) return -1;
    if (compareFraction(a, witness.right) > 0n) return 1;
    if (!contact.cell.isolation) return 0;
    contact.cell = refineConicContact(contact.cell);
  }
}

export function realizeSplineContact(contact: SplineContact): number {
  const { span } = contact;
  for (let cell = contact.cell; ; cell = refineConicContact(cell)) {
    const a = splineContactParameter(span, cell.bounds[0]);
    const b = splineContactParameter(span, cell.bounds[1]);
    const lo = roundLatticeRatio(a.n, a.d);
    const hi = roundLatticeRatio(b.n, b.d);
    if (lo === hi) {
      if (contact.side !== "interior") return lo;
      if (!(lo > span.start && lo < span.end)) throw new GeometryDomainError(conicIntersectionPrecision);
      const denominator = lattice(span.end) - lattice(span.start);
      const realized = exactBezierPointAt(cell.original, lattice(lo) - lattice(span.start), denominator);
      const origin = cell.original[0];
      if (contactPoint(cell) && rationalContactFidelity(realized, cell.patch, {
        x: lattice(roundLatticeRatio(origin.x, origin.w)), y: lattice(roundLatticeRatio(origin.y, origin.w)),
      })) return lo;
    }
    if (!cell.isolation) throw new GeometryDomainError(conicIntersectionPrecision);
  }
}
