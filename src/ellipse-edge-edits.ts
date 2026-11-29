import { splineSupportContacts } from "./spline-contacts.ts";
import { exactDelta, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { compareFraction, rationalContactFidelity } from "./bernstein.ts";
import type { Point, Shape } from "./cad.ts";
import { ellipseCardinalPhases, ellipseTurn, normalizeEllipsePhase } from "./ellipse-chart.ts";
import { circularDegreeSide, ellipseContactAngle, ellipseContactFromOtherChart, contactPoint, ellipseIntersectionPrecision, ellipseSupportContacts, refineConicContact, resolveContact, sameConicContact, type EllipseContactCell } from "./ellipse-contacts.ts";
import { ellipseStationPhase, nearestEllipseStation } from "./ellipse-projection.ts";
import { sliceEllipse, type EllipseBoundary } from "./ellipse-slice.ts";
import { ellipsePointAt, ellipsePointAtParameter, fullTurn, isFullEllipse, type Ellipse } from "./ellipse.ts";
import { quarterPi, scaledRatioBounds, trigScale } from "./fixed-trig.ts";
import { arcEndpoints, samePoint } from "./geometry.ts";
import { boundaryContactSupport, coincidentSplineSpanContacts, editingBoundaries, finiteContactAdmission, rejectCoincidentOverlap } from "./polyline-intersections.ts";

type Endpoint = "start" | "end";
type ScopedContact = {
  cell: EllipseContactCell;
  lap: bigint;
  limits: readonly [bigint, bigint];
};
const unit = lattice(1);

const startPhase = (ellipse: Ellipse) => lattice(ellipse.startParameter);
const endPhase = (ellipse: Ellipse) => startPhase(ellipse) + lattice(ellipse.sweepParameter);

function terminal(ellipse: Ellipse, end: boolean): EllipseBoundary {
  const point = ellipsePointAt(ellipse, end ? 1 : 0);
  return { phase: end ? endPhase(ellipse) : startPhase(ellipse), point, pick: point };
}

function contactPlacement(target: Ellipse, cell: EllipseContactCell, mode: "trim" | "extend") {
  const start = startPhase(target);
  const end = endPhase(target);
  const active = mode === "trim" ? [start, end] as const : [end, start + ellipseTurn] as const;
  const [lower, upper] = ellipseContactAngle(cell);
  for (const lap of [0n, ellipseTurn]) {
    if (isFullEllipse(target) && lap) break;
    const [lapLow, lapHigh] = scaledRatioBounds(lap, unit);
    const [beginLow, beginHigh] = scaledRatioBounds(active[0], unit);
    const [endLow, endHigh] = scaledRatioBounds(active[1], unit);
    const low = lower + lapLow;
    const high = upper + lapHigh;
    if (high < beginLow || low > endHigh) continue;
    if (low === high && (low === beginLow || low === endHigh) && !isFullEllipse(target)) return null;
    if ((low <= beginHigh && !(isFullEllipse(target) && cell.cardinal === 0n)) || high >= endLow) return;
    return { cell, lap, limits: active };
  }
  return null;
}

function compareContacts(a: ScopedContact, b: ScopedContact): number {
  if (a === b) return 0;
  if (a.lap !== b.lap) return a.lap < b.lap ? -1 : 1;
  if (a.cell.quarter !== b.cell.quarter) return a.cell.quarter - b.cell.quarter;
  for (;;) {
    if (sameConicContact(a.cell, b.cell)) return 0;
    if (a.cell.angularFrame || b.cell.angularFrame) {
      const [a0, a1] = ellipseContactAngle(a.cell);
      const [b0, b1] = ellipseContactAngle(b.cell);
      if (a1 < b0) return -1;
      if (b1 < a0) return 1;
    } else {
      if (compareFraction(a.cell.bounds[1], b.cell.bounds[0]) <= 0n) return -1;
      if (compareFraction(b.cell.bounds[1], a.cell.bounds[0]) <= 0n) return 1;
    }
    if (!a.cell.isolation && !b.cell.isolation) throw new GeometryDomainError(ellipseIntersectionPrecision);
    if (a.cell.isolation) a.cell = refineConicContact(a.cell);
    if (b.cell.isolation) b.cell = refineConicContact(b.cell);
  }
}

function realizedContact(target: Ellipse, contact: ScopedContact): EllipseBoundary {
  const { lap, limits } = contact;
  for (let cell = contact.cell; ; cell = refineConicContact(cell)) {
    const [lower, upper] = ellipseContactAngle(cell);
    const lo = roundLatticeRatio(lower * unit, trigScale);
    const hi = roundLatticeRatio(upper * unit, trigScale);
    if (lo === hi) {
      const phase = (cell.cardinal ?? lattice(lo)) + lap;
      if (!(lo >= 0 && lo < fullTurn) ||
          (!(phase > limits[0] && phase < limits[1]) && !(isFullEllipse(target) && phase === 0n)) ||
          (cell.cardinal === undefined && ellipseCardinalPhases.includes(lattice(lo)))) {
        throw new GeometryDomainError(ellipseIntersectionPrecision);
      }
      const point = ellipsePointAtParameter(target, lo);
      const exact = contactPoint(cell);
      if (exact && rationalContactFidelity({ x: lattice(point.x), y: lattice(point.y), w: 1n }, cell.patch,
          { x: lattice(target.center.x), y: lattice(target.center.y) })) {
        return { phase, point, pick: exact, contact: cell.patch };
      }
    }
    if (!cell.isolation) throw new GeometryDomainError(ellipseIntersectionPrecision);
  }
}

function ellipseCuts(target: Ellipse, inputs: readonly Shape[], mode: "trim" | "extend"): readonly ScopedContact[] {
  const cuts: ScopedContact[] = [];
  for (const boundary of editingBoundaries(inputs)) {
    if (boundary.kind === "spline") {
      cuts.push(...splineSupportContacts(boundary, target, ({ cell }) => {
        const angular = ellipseContactFromOtherChart(target, cell);
        return angular ? contactPlacement(target, angular, mode) : undefined;
      }, (_span, patch) => coincidentSplineSpanContacts(target, patch, mode === "extend" ? "exterior" : "trim").flatMap(({ cell }) => resolveContact(cell, refined => {
        const angular = ellipseContactFromOtherChart(target, refined);
        return angular ? contactPlacement(target, angular, mode) : undefined;
      }))));
      continue;
    }
    const contacts = ellipseSupportContacts(target, boundaryContactSupport(boundary), cell => {
      const placement = contactPlacement(target, cell, mode);
      if (placement === null) return null;
      const finite = finiteContactAdmission(boundary, cell);
      if (finite === "outside") return null;
      if (finite === "inside") return placement;
    });
    if (contacts === "coincident") rejectCoincidentOverlap(target, boundary, mode === "extend");
    else cuts.push(...contacts);
  }
  cuts.sort(compareContacts);
  return cuts.filter((cut, i) => i === 0 || compareContacts(cuts[i - 1], cut) !== 0);
}

function comparePick(picked: bigint, contact: ScopedContact): number {
  const [pickLow, pickHigh] = scaledRatioBounds(picked - contact.lap, unit);
  for (;;) {
    const [low, high] = ellipseContactAngle(contact.cell);
    const roundedLow = roundLatticeRatio(low * unit, trigScale);
    const roundedHigh = roundLatticeRatio(high * unit, trigScale);
    if (roundedLow === roundedHigh) {
      if (lattice(roundedLow) + contact.lap === picked) return 0;
      if (high < pickLow) return -1;
      if (low > pickHigh) return 1;
    }
    if (!contact.cell.isolation) return 0;
    contact.cell = refineConicContact(contact.cell);
  }
}

export function trimEllipse(target: Ellipse, inputs: readonly Shape[], pick: Point): readonly Ellipse[] {
  const picked = ellipseStationPhase(nearestEllipseStation(target, pick));
  const cuts = ellipseCuts(target, inputs, "trim");
  const closed = isFullEllipse(target);
  if (closed && cuts.length < 2) throw new GeometryDomainError("Trimming a full ellipse requires at least two distinct cutting intersections.");
  if (!cuts.length) throw new GeometryDomainError("The boundaries do not cut the interior of the elliptical target.");
  const next = cuts.findIndex(cut => {
    const comparison = comparePick(picked, cut);
    if (!comparison) {
      throw new GeometryDomainError("The pick is on a cutting boundary, or cannot be distinguished from it. Pick inside the interval to remove.");
    }
    return comparison > 0;
  });
  const earlier = next < 0 ? cuts.at(-1)! : cuts[next - 1];
  const later = cuts[next];
  const before = earlier ? realizedContact(target, earlier) : undefined;
  const after = later ? realizedContact(target, later) : undefined;
  if (closed) {
    const start = after ?? realizedContact(target, cuts[0]);
    const end = before ?? realizedContact(target, cuts.at(-1)!);
    return [sliceEllipse(target, start, end.phase > start.phase ? end : { ...end, phase: end.phase + ellipseTurn }, "Trim")];
  }
  return [
    ...(before ? [sliceEllipse(target, terminal(target, false), before, "Trim")] : []),
    ...(after ? [sliceEllipse(target, after, terminal(target, true), "Trim")] : []),
  ];
}

function requireOpen(target: Ellipse) {
  if (isFullEllipse(target)) throw new GeometryDomainError("Extend requires an open elliptical arc with terminal endpoints.");
}

export function chooseEllipseExtendEndpoint(target: Ellipse, pick: Point): Endpoint {
  requireOpen(target);
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new GeometryDomainError("Extend pick coordinates must be finite.");
  const a = exactDelta(pick, terminal(target, false).point);
  const b = exactDelta(pick, terminal(target, true).point);
  const first = a.x ** 2n + a.y ** 2n;
  const last = b.x ** 2n + b.y ** 2n;
  if (first === last) throw new GeometryDomainError("The pick is equally close to both endpoints. Pick nearer one end.");
  return first < last ? "start" : "end";
}

export function extendEllipse(target: Ellipse, inputs: readonly Shape[], endpoint: Endpoint): Ellipse {
  requireOpen(target);
  const cuts = ellipseCuts(target, inputs, "extend");
  const candidate = endpoint === "end" ? cuts[0] : cuts.at(-1);
  if (!candidate) throw new GeometryDomainError("No forward boundary intersection extends this elliptical endpoint without making a full ellipse.");
  const closest = realizedContact(target, candidate);
  if (endpoint === "end") return sliceEllipse(target, terminal(target, false), closest, "Extend");
  const phase = normalizeEllipsePhase(closest.phase);
  const shift = closest.phase - phase;
  const end = terminal(target, true);
  return sliceEllipse(target, { ...closest, phase }, { ...end, phase: end.phase + ellipseTurn - shift }, "Extend");
}


export type CircularEllipseCut = Readonly<{ progress: number; angle: number; cell: EllipseContactCell }>;

export function validateCircularEllipseContacts(
  arc: Extract<Shape, { kind: "arc" }>, first?: CircularEllipseCut, last?: CircularEllipseCut,
): void {
  const endpoints = arcEndpoints(arc);
  const center = { x: lattice(arc.center.x), y: lattice(arc.center.y) };
  if (samePoint(...endpoints)) throw new GeometryDomainError(ellipseIntersectionPrecision);
  for (const [i, cut] of [first, last].entries()) {
    if (!cut) continue;
    const point = endpoints[i];
    if (!rationalContactFidelity({ x: lattice(point.x), y: lattice(point.y), w: 1n }, cut.cell.patch, center)) {
      throw new GeometryDomainError(ellipseIntersectionPrecision);
    }
  }
}

export function circularEllipseCuts(
  target: Extract<Shape, { kind: "arc" | "circle" }>, inputs: readonly Shape[], mode: "trim" | "extend",
): readonly CircularEllipseCut[] {
  const support: Ellipse = { kind: "ellipse", center: target.center, majorAxis: { x: target.radius, y: 0 },
    ratio: 1, startParameter: 0, sweepParameter: fullTurn };
  const turn = lattice(360);
  const start = target.kind === "arc" ? lattice(target.startAngle) : 0n;
  const sweep = target.kind === "arc" ? lattice(target.sweepAngle) : turn;
  const cuts: { position: bigint; angle: number; cell: EllipseContactCell }[] = [];
  const arc = target.kind === "arc" ? target : { ...target, kind: "arc" as const, startAngle: 0, sweepAngle: 360 };
  const round = { kind: "round" as const, arc };
  for (const boundary of editingBoundaries(inputs)) {
    const consume = (cell: EllipseContactCell) => {
      const targetDomain = finiteContactAdmission(round, cell);
      if (mode === "trim" ? targetDomain === "outside" : targetDomain === "inside") return null;
      const inside = boundary.kind === "spline" ? "inside" : finiteContactAdmission(boundary, cell);
      if (inside === "outside") return null;
      if (inside === "unresolved" || targetDomain === "unresolved") return;
      const [lo, hi] = ellipseContactAngle(cell);
      const degrees = 45n * unit;
      const lowPhase = cell.cardinal !== undefined ? lattice(cell.quarter * 90)
        : lattice(roundLatticeRatio(lo * degrees, quarterPi[1]));
      const highPhase = cell.cardinal !== undefined ? lowPhase : lattice(roundLatticeRatio(hi * degrees, quarterPi[0]));
      if (lowPhase !== highPhase) return;
      if (lowPhase === turn) throw new GeometryDomainError(ellipseIntersectionPrecision);
      const position = (lowPhase - start + turn) % turn;
      const onEndpoint = position === 0n || position === sweep;
      if (target.kind === "arc" && onEndpoint) {
        const cx = lattice(target.center.x);
        const cy = lattice(target.center.y);
        if (circularDegreeSide(cell, lowPhase, p => ({ x: p.x - cx * p.w, y: p.y - cy * p.w })) !== 0) {
          throw new GeometryDomainError(ellipseIntersectionPrecision);
        }
        return null;
      }
      if (target.kind === "arc" && (mode === "trim" ? position >= sweep : position <= sweep)) return null;
      // Require a small enough contact enclosure to verify the emitted
      // native ARC endpoints after the retained interval is chosen.
      if (!contactPoint(cell)) return;
      return { position, angle: roundLatticeRatio(lowPhase, 1n), cell };
    };
    if (boundary.kind === "spline") {
      cuts.push(...splineSupportContacts(boundary, boundaryContactSupport(round), ({ cell }) => {
        const angular = ellipseContactFromOtherChart(support, cell);
        return angular ? consume(angular) : undefined;
      }, (_span, patch) => coincidentSplineSpanContacts(round, patch, mode === "extend" ? "exterior" : "trim").flatMap(({ cell }) => resolveContact(cell, refined => {
        const angular = ellipseContactFromOtherChart(support, refined);
        return angular ? consume(angular) : undefined;
      }))));
    } else {
      const contacts = ellipseSupportContacts(support, boundaryContactSupport(boundary), consume);
      if (contacts === "coincident") rejectCoincidentOverlap(round, boundary, mode === "extend");
      else cuts.push(...contacts);
    }
  }
  cuts.sort((a, b) => a.position < b.position ? -1 : a.position > b.position ? 1 : 0);
  return cuts.flatMap((cut, i) => {
    const prior = cuts[i - 1];
    const progress = roundLatticeRatio(cut.position, 1n);
    if (prior && progress === roundLatticeRatio(prior.position, 1n)) {
      if (!sameConicContact(prior.cell, cut.cell)) throw new GeometryDomainError(ellipseIntersectionPrecision);
      return [];
    }
    return [{ progress, angle: cut.angle, cell: cut.cell }];
  });
}
