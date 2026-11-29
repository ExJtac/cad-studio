import { encloseLatticeLength, exactDelta, GeometryDomainError, lattice, orientation, roundedLatticeLength, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { projectFiniteEdge, type EdgeParameter } from "./curve-projection.ts";
import { samePoint } from "./geometry.ts";
import { bulgedCircleSide, bulgedOffsetCollapses, bulgedSupportDistance, segmentContacts } from "./polyline-intersections.ts";
import { polylineArcFromBulge, polylineSegmentTangent, type PolylineSegment } from "./polyline.ts";

export type OffsetGapMode = 0 | 1 | 2;
type Vector = ReturnType<typeof exactDelta>;

export type OffsetSourceEdge = Readonly<{
  kind: "parallel";
  sourceIndex: number;
  source: PolylineSegment;
  displaced: PolylineSegment;
}>;

const sublattice = 1n << 128n;
const accuracy = 1n << 26n;
const precision = "The requested offset distance cannot be represented at these coordinates. Move geometry nearer the origin or use a representable distance.";
const unit = lattice(1);
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y;
const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x;

export function offsetNormalPoint(origin: Point, tangent: Vector, signedDistance: number): Point {
  const signed = lattice(signedDistance);
  const normal = { x: -tangent.y * signed, y: tangent.x * signed };
  const squared = dot(tangent, tangent);
  const coordinate = (axis: keyof Point) => {
    const component = normal[axis];
    if (component === 0n) return origin[axis];
    const [lower, upper] = encloseLatticeLength(component * component, squared, sublattice);
    const originUnits = lattice(origin[axis]);
    const sign = component > 0n ? 1n : -1n;
    const value = roundLatticeRatio(originUnits * sublattice + sign * lower, sublattice);
    const alternative = roundLatticeRatio(originUnits * sublattice + sign * upper, sublattice);
    const achieved = sign * (lattice(value) - originUnits) * sublattice;
    const budget = (signed > 0n ? signed : -signed) * sublattice;
    if (value !== alternative || accuracy * (upper - achieved) > budget || accuracy * (achieved - lower) > budget) {
      throw new GeometryDomainError(precision);
    }
    return value;
  };
  return { x: coordinate("x"), y: coordinate("y") };
}

export function checkParallelOffset(source: PolylineSegment, result: PolylineSegment, signed: number): void {
  const shift = lattice(signed);
  const tolerance = (shift < 0n ? -shift : shift) * sublattice / accuracy;
  if (source.kind === "line") {
    const along = exactDelta(source.end, source.start);
    const squared = dot(along, along);
    for (const point of [result.start, result.end]) {
      const across = cross(along, exactDelta(point, source.start)) * accuracy;
      const requested = shift * accuracy;
      const budget = shift < 0n ? -shift : shift;
      const lo = requested - budget;
      const hi = requested + budget;
      const hasSign = (across > 0n) === (shift > 0n);
      const min = shift > 0n ? lo : hi;
      const max = shift > 0n ? hi : lo;
      if (!hasSign || across ** 2n < min ** 2n * squared || across ** 2n > max ** 2n * squared) throw new GeometryDomainError(precision);
    }
    return;
  }
  if (result.kind !== "arc") throw new GeometryDomainError(precision);
  const requested = (source.bulge > 0 ? -shift : shift) * sublattice;
  for (const point of [result.start, result.midpoint, result.end]) {
    const [lower, upper] = bulgedSupportDistance(source, point, sublattice);
    if (lower < requested - tolerance || upper > requested + tolerance) throw new GeometryDomainError(precision);
  }
}

export function sourceOffsetSide(edges: readonly PolylineSegment[], pick: Point): 1 | -1 {
  const picks = edges.flatMap(edge => projectFiniteEdge(edge, pick).map(candidate => ({
    ...candidate, side: edge.kind === "line" ? orientation(edge.start, edge.end, pick)
      : -Math.sign(edge.bulge) * bulgedCircleSide(edge, pick),
  })));
  if (picks.some(candidate => candidate.distance === 0)) {
    throw new GeometryDomainError("Pick a side away from the polyline boundary.");
  }
  // A pick on a supporting line beyond a terminal vertex has no side for
  // that edge. An incident edge can still give a definite side of the path.
  const sided = picks.filter(candidate => candidate.side !== 0);
  const nearest = sided.reduce<typeof picks[number] | undefined>((best, current) =>
    !best || current.distance < best.distance ? current : best, undefined);
  if (!nearest || sided.some(candidate =>
    candidate.side !== nearest.side &&
    candidate.distance - nearest.distance <= candidate.uncertainty + nearest.uncertainty)) {
    throw new GeometryDomainError("The offset side is ambiguous. Pick nearer one side of a source segment.");
  }
  return nearest.side > 0 ? 1 : -1;
}

export function rawOffsetEdges(edges: readonly PolylineSegment[], signed: number): readonly (OffsetSourceEdge | undefined)[] {
  return edges.map((source, sourceIndex) => {
    if (source.kind === "arc" && bulgedOffsetCollapses(source, signed)) return;
    const start = offsetNormalPoint(source.start, polylineSegmentTangent(source, 0), signed);
    const end = offsetNormalPoint(source.end, polylineSegmentTangent(source, 1), signed);
    if (samePoint(start, end)) throw new GeometryDomainError(precision);
    const displaced = source.kind === "line" ? { kind: "line" as const, start, end } : polylineArcFromBulge(start, end, source.bulge);
    if (source.kind === "arc" && displaced.kind === "arc") {
      const expected = offsetNormalPoint(source.midpoint, exactDelta(source.end, source.start), signed);
      if (Math.hypot(displaced.midpoint.x - expected.x, displaced.midpoint.y - expected.y) / Math.abs(signed) > Math.sqrt(Number.EPSILON)) {
        throw new GeometryDomainError(precision);
      }
    }
    return { kind: "parallel", sourceIndex, source, displaced };
  });
}

type CornerStation = Readonly<{ point: Point; parameter: EdgeParameter }>;
type Gap = Readonly<{ kind: "gap"; cornerIndex: number; start: Point; end: Point; bulge: number }>;
type Corner = Readonly<{ prior: CornerStation; next: CornerStation; gap?: Gap }>;
export type OffsetPart = Readonly<{
  start: Point; end: Point; bulge: number;
  provenance: Readonly<{
    kind: "parallel"; sourceIndex: number; start: EdgeParameter; end: EdgeParameter;
  }> | Readonly<{ kind: "gap"; cornerIndex: number; previous: EdgeParameter; next: EdgeParameter; start?: EdgeParameter; end?: EdgeParameter }>;
}>;
export type OffsetRun = Readonly<{ parts: readonly OffsetPart[]; closed: boolean }>;

function stableUnit(vector: Vector): Point {
  const ax = vector.x < 0n ? -vector.x : vector.x;
  const ay = vector.y < 0n ? -vector.y : vector.y;
  const magnitude = ax > ay ? ax : ay;
  if (magnitude === 0n) throw new GeometryDomainError("A reversing corner has no unique sharp or chamfered offset.");
  const x = roundLatticeRatio(vector.x * unit, magnitude);
  const y = roundLatticeRatio(vector.y * unit, magnitude);
  const length = Math.hypot(x, y);
  return { x: x / length, y: y / length };
}

function nearestContact<T extends { point: Point }>(contacts: readonly T[], corner: Point): T | undefined {
  let best: T | undefined;
  let squared: bigint | undefined;
  for (const item of contacts) {
    const displacement = exactDelta(item.point, corner);
    const distance = dot(displacement, displacement);
    if (squared === undefined || distance < squared) {
      best = item;
      squared = distance;
    } else if (distance === squared && best && !samePoint(best.point, item.point)) {
      throw new GeometryDomainError("The offset corner has two equally close support intersections. Use a different distance or gap mode.");
    }
  }
  return best;
}

function cornerBisector(before: Vector, after: Vector): Vector {
  const a = stableUnit(before);
  const b = stableUnit(after);
  // The left of the sum of tangents bisects the two left normals.
  return { x: lattice(a.x + b.x), y: lattice(a.y + b.y) };
}

export function signedNormalDistance(origin: Point, tangent: Vector, pick: Point): number {
  const area = cross(tangent, exactDelta(pick, origin));
  return (area < 0n ? -1 : 1) * roundedLatticeLength(area * area, dot(tangent, tangent));
}

export function cornerGapThroughDistance(prior: PolylineSegment, next: PolylineSegment, pick: Point, mode: OffsetGapMode): number | undefined {
  if (mode === 0) return;
  const a = polylineSegmentTangent(prior, 1);
  const b = polylineSegmentTangent(next, 0);
  const turn = cross(a, b);
  if (!turn) return;
  const sign = turn > 0n ? -1 : 1;
  const corner = prior.end;
  if (mode === 2) {
    const signed = signedNormalDistance(corner, cornerBisector(a, b), pick);
    return Math.sign(signed) === sign ? signed : undefined;
  }
  const ray = exactDelta(pick, corner);
  const normal = ({ x, y }: Vector): Vector => ({ x: -BigInt(sign) * y, y: BigInt(sign) * x });
  const before = normal(a);
  const after = normal(b);
  // A fillet owns only the sector between the offset endpoint normals.
  if (cross(before, ray) * turn < 0n || cross(ray, after) * turn < 0n) return;
  return sign * roundedLatticeLength(dot(ray, ray), 1n);
}

function lineBefore(distance: number, corner: Point, before: Vector, after: Vector): PolylineSegment {
  const bisector = cornerBisector(before, after);
  const center = offsetNormalPoint(corner, bisector, distance);
  const along = { x: bisector.y, y: -bisector.x };
  return {
    kind: "line",
    start: offsetNormalPoint(center, along, -Math.abs(distance)),
    end: offsetNormalPoint(center, along, Math.abs(distance)),
  };
}

function cornerOffset(prior: OffsetSourceEdge, next: OffsetSourceEdge, signed: number, mode: OffsetGapMode): Corner | undefined {
  const vertex = prior.source.end;
  const priorEnd = { point: prior.displaced.end, parameter: 1 };
  const nextStart = { point: next.displaced.start, parameter: 0 };
  if (samePoint(priorEnd.point, nextStart.point)) return { prior: priorEnd, next: nextStart };
  const a = polylineSegmentTangent(prior.source, 1);
  const b = polylineSegmentTangent(next.source, 0);
  const turn = cross(a, b);
  const alignment = dot(a, b);
  if (turn === 0n && alignment < 0n && mode !== 1) {
    throw new GeometryDomainError("A reversing corner has no unique sharp or chamfered offset. Use a fillet gap or change the source path.");
  }
  const outer = turn === 0n ? alignment < 0n : (turn > 0n) !== (signed > 0);
  if (outer && mode === 1) {
    const first = stableUnit(a);
    const second = stableUnit(b);
    const angle = turn === 0n ? -Math.sign(signed) * Math.PI
      : Math.atan2(first.x * second.y - first.y * second.x, first.x * second.x + first.y * second.y);
    return { prior: priorEnd, next: nextStart, gap: {
      kind: "gap", cornerIndex: next.sourceIndex,
      start: priorEnd.point, end: nextStart.point, bulge: Math.tan(angle / 4),
    } };
  }
  if (outer && mode === 2) {
    const chamfer = lineBefore(signed, vertex, a, b);
    const before = segmentContacts(prior.displaced, chamfer, "end", "line-all");
    const after = segmentContacts(next.displaced, chamfer, "start", "line-all");
    if (before.kind !== "points" || after.kind !== "points") return;
    const first = nearestContact(before.contacts, vertex);
    const last = nearestContact(after.contacts, vertex);
    if (!first || !last) return;
    return {
      prior: { point: first.point, parameter: first.first.parameter }, next: { point: last.point, parameter: last.first.parameter },
      ...(samePoint(first.point, last.point) ? {} : {
        gap: { kind: "gap", cornerIndex: next.sourceIndex, start: first.point, end: last.point, bulge: 0 },
      }),
    };
  }
  const contacts = segmentContacts(prior.displaced, next.displaced, outer ? "end" : "trim", outer ? "start" : "trim");
  if (contacts.kind !== "points") return;
  const joint = nearestContact(contacts.contacts, vertex);
  return joint && {
    prior: { point: joint.point, parameter: joint.first.parameter },
    next: { point: joint.point, parameter: joint.second.parameter },
  };
}

function parameterNumber(parameter: EdgeParameter): number {
  return typeof parameter === "number" ? parameter : roundLatticeRatio(parameter.numerator * unit, parameter.denominator);
}

function parallelPart(edge: OffsetSourceEdge, from: CornerStation, to: CornerStation): OffsetPart | undefined {
  if (samePoint(from.point, to.point)) return;
  const bulge = edge.displaced.kind === "line" ? 0 :
    from.parameter === 0 && to.parameter === 1 ? edge.displaced.bulge :
      Math.tan(Math.atan(edge.displaced.bulge) * (parameterNumber(to.parameter) - parameterNumber(from.parameter)));
  if (edge.displaced.kind === "arc" && (!bulge || !Number.isFinite(bulge))) throw new GeometryDomainError(precision);
  return {
    start: from.point, end: to.point, bulge,
    provenance: { kind: "parallel", sourceIndex: edge.sourceIndex, start: from.parameter, end: to.parameter },
  };
}

/** Directed raw paths keep each source station, including overlapping runs to be split by topology. */
export function rawOffsetRuns(edges: readonly PolylineSegment[], closed: boolean, signed: number, mode: OffsetGapMode): readonly OffsetRun[] {
  const shifted = rawOffsetEdges(edges, signed);
  const count = shifted.length;
  const corners = shifted.map((edge, i) => {
    if (i === 0 && !closed) return;
    const prior = shifted[(i - 1 + count) % count];
    return prior && edge ? cornerOffset(prior, edge, signed, mode) : undefined;
  });
  const closedRun = closed && corners.every(corner => corner !== undefined);
  const initial = closedRun || !closed ? 0 : corners.findIndex(corner => corner === undefined);
  const result: OffsetRun[] = [];
  let parts: OffsetPart[] = [];
  const finish = (close: boolean) => {
    if (parts.length) result.push({ parts, closed: close });
    parts = [];
  };
  for (let step = 0; step < count; step++) {
    const index = (initial + step) % count;
    const edge = shifted[index];
    if (!edge) { finish(false); continue; }
    const before = corners[index];
    const after = !closed && index === count - 1 ? undefined : corners[(index + 1) % count];
    const from = before?.next ?? { point: edge.displaced.start, parameter: 0 };
    const to = after?.prior ?? { point: edge.displaced.end, parameter: 1 };
    const part = parallelPart(edge, from, to);
    if (part) parts.push(part);
    if (after?.gap) parts.push({
      start: after.gap.start, end: after.gap.end, bulge: after.gap.bulge,
      provenance: { kind: "gap", cornerIndex: after.gap.cornerIndex, previous: after.prior.parameter, next: after.next.parameter },
    });
    if (!after) finish(false);
  }
  finish(closedRun);
  return result;
}
