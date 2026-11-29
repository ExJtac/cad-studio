import { GeometryDomainError, exactDelta, lattice, roundLatticeRatio } from "./analytic.ts";
import { sameExactBezierPoint, type ExactBezierPole } from "./bernstein.ts";
import type { Point, Shape } from "./cad.ts";
import { conicIntersectionPrecision, contactPoint } from "./ellipse-contacts.ts";
import { boundaryContactSupport, coincidentSplineSpanContacts, finiteBoundaries, finiteContactAdmission, nearestRayContact } from "./polyline-intersections.ts";
import { compareSplineContacts, compareSplineContactToPick, realizeSplineContact, splineSupportContacts,
  type SplineContact } from "./spline-contacts.ts";
import { nearestSplineStation } from "./spline-projection.ts";
import { retainSplineCycle, splineRetainedInterval, splineSeamIsContinuous } from "./spline-slice.ts";
import { independentFitExchange } from "./spline-edit.ts";
import { createControlSpline, exactSplineBezierPatch, spliceSplineIntervals, splineDomain, splineSpans, type Spline, type SplineIntervalMapping } from "./spline.ts";

type TrimResult = Readonly<{
  pieces: readonly Spline[];
  intervals: readonly (readonly SplineIntervalMapping[])[];
}>;

function splineCuts(target: Spline, boundaries: readonly Shape[]): readonly SplineContact[] {
  const contacts = finiteBoundaries(boundaries).flatMap(boundary =>
    splineSupportContacts(target, boundaryContactSupport(boundary), contact => {
      const state = finiteContactAdmission(boundary, contact.cell);
      return state === "inside" ? contact : state === "outside" ? null : undefined;
    }, (span, patch) => coincidentSplineSpanContacts(boundary, patch).map(contact => ({ span, ...contact }))));
  contacts.sort(compareSplineContacts);
  return contacts.filter((cut, i) => i === 0 || compareSplineContacts(contacts[i - 1], cut) !== 0);
}

export function trimSplineGeometry(target: Spline, boundaries: readonly Shape[], pick: Point): TrimResult {
  const picked = nearestSplineStation(target, pick);
  const [start, end] = splineDomain(target);
  const spans = splineSpans(target);
  const gaps = spans.flatMap((span, index) => {
    if (!span.breakBefore) return [];
    const before = exactSplineBezierPatch(target, spans[index - 1]).at(-1)!;
    const after = exactSplineBezierPatch(target, span)[0];
    return sameExactBezierPoint(before, after) ? [] : [index];
  });
  const cyclic = target.form !== "open" && splineSeamIsContinuous(target);
  const closed = cyclic && !gaps.length;
  const count = spans.length;
  const slot = new Map(spans.map((span, index) => [span.index, index]));
  const pickedSlot = slot.get(picked.span.index)!;
  const previousGap = gaps.findLast(index => index <= pickedSlot) ?? (cyclic && gaps.length ? gaps.at(-1)! - count : 0);
  const nextGap = gaps.find(index => index > pickedSlot) ?? (cyclic && gaps.length ? gaps[0] + count : count);
  const indexOf = (cut: SplineContact) => {
    const index = slot.get(cut.span.index)!;
    if (cyclic && !closed && index < previousGap) return index + count;
    if (cyclic && !closed && index >= nextGap) return index - count;
    return index;
  };
  const relevant = splineCuts(target, boundaries).filter(cut => {
    const index = indexOf(cut);
    return index >= previousGap && index < nextGap &&
      (closed || ((index !== previousGap || cut.side !== "right") && (index !== nextGap - 1 || cut.side !== "left")));
  }).sort((a, b) => indexOf(a) - indexOf(b) || compareSplineContacts(a, b));
  const hasSeamStart = relevant.some(cut => cut.span.start === start && cut.side === "right");
  const ordered = cyclic && hasSeamStart ? relevant.filter(cut => cut.span.end !== end || cut.side !== "left") : relevant;
  if (closed && ordered.length < 2) throw new GeometryDomainError("Trimming a closed spline requires at least two distinct cutting intersections.");
  if (!ordered.length) throw new GeometryDomainError("The boundaries do not cut the selected spline interval.");
  const next = ordered.findIndex(cut => {
    const relation = indexOf(cut) === slot.get(cut.span.index) ? compareSplineContactToPick(target, cut, picked) : indexOf(cut) - pickedSlot;
    if (!relation) throw new GeometryDomainError("The pick is on a cutting boundary or indistinguishable from it. Pick inside the interval to remove.");
    return relation > 0;
  });
  const before = next < 0 ? ordered.at(-1) : ordered[next - 1];
  const after = ordered[next];
  if (closed) {
    const from = realizeSplineContact(after ?? ordered[0]);
    const to = realizeSplineContact(before ?? ordered.at(-1)!);
    if (from === to || (from === end && to === start)) throw new GeometryDomainError(conicIntersectionPrecision);
    const kept = retainSplineCycle(target, from, to);
    return { pieces: [kept.spline], intervals: [kept.intervals] };
  }
  const phase = (index: number) => spans[(index + count) % count].start;
  const low = before ? realizeSplineContact(before) : phase(previousGap);
  const high = after ? realizeSplineContact(after) : !cyclic && nextGap === count ? end : phase(nextGap);
  if (cyclic) {
    if (low === high) throw new GeometryDomainError(conicIntersectionPrecision);
    const kept = retainSplineCycle(target, high, low);
    return { pieces: [kept.spline], intervals: [kept.intervals] };
  }
  if (!(low < high)) throw new GeometryDomainError(conicIntersectionPrecision);
  const ranges: (readonly [number, number])[] = [
    ...(start < low ? [[start, low] as const] : []),
    ...(high < end ? [[high, end] as const] : []),
  ];
  return { pieces: ranges.map(([a, b]) => splineRetainedInterval(target, a, b)),
    intervals: ranges.map(range => [{ source: range, output: range }]) };
}


type Endpoint = "start" | "end";
type ExtendResult = Readonly<{
  spline: Spline;
  intervals: readonly SplineIntervalMapping[];
  extension: readonly [number, number];
}>;

function splineTerminals(source: Spline) {
  if (source.form !== "open") throw new GeometryDomainError("Extend requires an open spline with terminal endpoints.");
  const spans = splineSpans(source);
  return [exactSplineBezierPatch(source, spans[0]), exactSplineBezierPatch(source, spans.at(-1)!)];
}

function roundedPole(pole: ExactBezierPole): Point {
  return { x: roundLatticeRatio(pole.x, pole.w), y: roundLatticeRatio(pole.y, pole.w) };
}

export function chooseSplineExtendEndpoint(source: Spline, pick: Point): Endpoint {
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new GeometryDomainError("Enter a finite spline endpoint pick.");
  const [first, last] = splineTerminals(source);
  const a = exactDelta(pick, roundedPole(first[0]));
  const b = exactDelta(pick, roundedPole(last.at(-1)!));
  const start = a.x ** 2n + a.y ** 2n;
  const end = b.x ** 2n + b.y ** 2n;
  if (start === end) throw new GeometryDomainError("The pick is equally close to both endpoints. Pick nearer one end.");
  return start < end ? "start" : "end";
}

export function extendSplineGeometry(source: Spline, boundaries: readonly Shape[], endpoint: Endpoint): ExtendResult {
  const patches = splineTerminals(source);
  const beginning = endpoint === "start";
  const patch = beginning ? patches[0] : patches[1].toReversed();
  const origin = patch[0];
  const prior = patch.find(pole => !sameExactBezierPoint(origin, pole));
  if (!prior) throw new GeometryDomainError("The terminal spline span has no defined tangent. Choose the other end or edit its controls.");
  // The first different projected control gives the first nonzero endpoint
  // displacement coefficient. Both patch orders point into the source.
  const direction = { x: origin.x * prior.w - prior.x * origin.w, y: origin.y * prior.w - prior.y * origin.w };
  const contact = nearestRayContact(origin, direction, boundaries);
  if (!contact) throw new GeometryDomainError("No forward finite boundary intersection extends this spline endpoint.");
  const finish = contactPoint(contact);
  if (!finish) throw new GeometryDomainError(conicIntersectionPrecision);
  const join = roundedPole(origin);
  const realized = exactDelta(finish, join);
  const along = realized.x * direction.x + realized.y * direction.y;
  const cross = realized.x * direction.y - realized.y * direction.x;
  if (along <= 0n || (cross < 0n ? -cross : cross) << 26n > along) {
    throw new GeometryDomainError("The spline extension cannot retain its tangent at available coordinate precision.");
  }
  const [from, to] = splineDomain(source);
  const base = splineRetainedInterval(source, from, to);
  const spans = splineSpans(source);
  const step = beginning ? lattice(spans[0].end) - lattice(from) : lattice(to) - lattice(spans.at(-1)!.start);
  let range: readonly [number, number] = [0, 1];
  try {
    const next = roundLatticeRatio(beginning ? lattice(from) - step : lattice(to) + step, 1n);
    const attach = beginning ? from : to;
    if (next !== attach) range = beginning ? [next, attach] : [attach, next];
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
  }
  const controls = beginning ? [...Array<Point>(source.degree).fill(finish), join]
    : [join, ...Array<Point>(source.degree).fill(finish)];
  const extension = createControlSpline(controls, source.degree, {
    knots: [...Array<number>(source.degree + 1).fill(range[0]), ...Array<number>(source.degree + 1).fill(range[1])],
  });
  const stitched = beginning
    ? spliceSplineIntervals(extension, base, lattice(range[1]) - lattice(from))
    : spliceSplineIntervals(base, extension, lattice(to) - lattice(range[0]));
  const retainedIndex = beginning ? 1 : 0;
  return { spline: { ...stitched.spline, ...independentFitExchange(source) },
    intervals: [stitched.intervals[retainedIndex]], extension: stitched.intervals[1 - retainedIndex].output };
}
