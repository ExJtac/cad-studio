import { coordinateStep, exactDelta, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Entity, Point } from "./cad.ts";
import { ellipsePointAt, ellipseRelativePointAt, type Ellipse } from "./ellipse.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineArcPoint, polylineSegments, standaloneArcBulge, type CurvedPolylineSegment, type Polyline } from "./polyline.ts";
import { hasSplineFitData, planSplineEdit } from "./spline-edit.ts";
import { createControlSpline, exactSplineBezierPatch, sameExactBezierPoint, splineAffineFrame, splineDomain,
  splineSpans, splineSubcurve, type Spline } from "./spline.ts";

export type SplineJoinMember = Readonly<{
  source: Entity & (Spline | Arc | Ellipse | Polyline | { kind: "line"; start: Point; end: Point });
  start: Point; end: Point; reversed: boolean;
}>;
export type SplineJoinInterval = Readonly<{
  sourceId: string;
  sourceSegment?: number;
  source: readonly [number, number];
  output: readonly [number, number];
  parameterization: "affine" | "rational-angle";
  conicWeight?: number;
}>;

type Piece = Readonly<{
  shape: Spline;
  source: readonly [number, number];
  conicWeight?: number;
  sourceSegment?: number;
  reversed?: boolean;
}>;

const unit = lattice(1);
const precision = "Join cannot retain this member’s rational curve at available precision. Keep the affected members separate or move the drawing nearer the origin.";
const determinant = (a: { x: bigint; y: bigint }, b: { x: bigint; y: bigint }) => a.x * b.y - a.y * b.x;
const abs = (value: bigint) => value < 0n ? -value : value;

function linePiece(start: Point, end: Point, reversed: boolean, sourceSegment?: number): Piece {
  return { shape: createControlSpline([start, end], 1), source: reversed ? [1, 0] : [0, 1], sourceSegment };
}

function bulgedQuadratic(start: Point, end: Point, bulge: number): Spline {
  const b = lattice(bulge);
  const numerator = unit * unit - b * b;
  const denominator = unit * unit + b * b;
  const weight = roundLatticeRatio(numerator * unit, denominator);
  const chord = exactDelta(end, start);
  const arm = { x: -chord.y, y: chord.x };
  const control = (axis: "x" | "y") => roundLatticeRatio(
    (lattice(start[axis]) + lattice(end[axis])) * numerator - 2n * unit * b * arm[axis], 2n * numerator);
  const middle = { x: control("x"), y: control("y") };
  if (determinant(chord, exactDelta(middle, start)) === 0n) throw new GeometryDomainError(precision);
  return createControlSpline([start, middle, end], 2, { weights: [1, weight, 1] });
}

function expectedSagitta(frame: Spline, offset: { x: bigint; y: bigint }): void {
  const [start, control, end] = frame.controlPoints;
  const chord = exactDelta(end, start);
  const bend = { x: 2n * lattice(control.x) - lattice(start.x) - lattice(end.x),
    y: 2n * lattice(control.y) - lattice(start.y) - lattice(end.y) };
  const weight = lattice(frame.weights[1]);
  const divisor = 2n * (unit + weight);
  const actual = determinant(chord, bend) * weight;
  const expected = determinant(chord, offset) * divisor;
  if (!expected || !actual || (actual < 0n) !== (expected < 0n)) throw new GeometryDomainError(precision);
  const cell = (axis: "x" | "y") => lattice(Math.max(coordinateStep(start[axis]), coordinateStep(control[axis]), coordinateStep(end[axis])));
  const rounded = (abs(chord.x) * cell("y") + abs(chord.y) * cell("x")) * divisor * 4n;
  if (abs(actual - expected) > rounded + (abs(expected) >> 26n)) throw new GeometryDomainError(precision);
}

/** A rational conic uses angular source fractions, never linear angle t. */
function conicPieces(item: Arc | Ellipse | CurvedPolylineSegment, start: Point, end: Point,
    reversed: boolean, sourceSegment?: number): readonly Piece[] {
  const curved = "bulge" in item;
  const radians = curved ? 4 * Math.atan(item.bulge) : item.kind === "ellipse"
    ? item.sweepParameter : item.sweepAngle * Math.PI / 180;
  const count = Math.ceil(Math.abs(radians) / (Math.PI / 2));
  const point = (fraction: number) => curved ? polylineArcPoint(item, fraction) : item.kind === "ellipse"
    ? ellipsePointAt(item, fraction) : arcPointAt(item, fraction);
  return Array.from({ length: count }, (_, i) => {
    const sourcePart = reversed ? count - i - 1 : i;
    const lo = sourcePart / count;
    const hi = (sourcePart + 1) / count;
    const from = reversed ? hi : lo;
    const to = reversed ? lo : hi;
    const a = i ? point(from) : start;
    const b = i + 1 < count ? point(to) : end;
    if (samePoint(a, b)) throw new GeometryDomainError(precision);
    let shape: Spline;
    if (curved) {
      const bulge = (count === 1 ? item.bulge : Math.tan(Math.atan(item.bulge) / count)) * (reversed ? -1 : 1);
      shape = bulgedQuadratic(a, b, bulge);
      const old = exactDelta(point(to), point(from));
      const encoded = lattice(bulge);
      expectedSagitta(shape, { x: old.y * encoded / (2n * unit), y: -old.x * encoded / (2n * unit) });
    } else if (item.kind === "arc") {
      const arc = { ...item, startAngle: (item.startAngle + item.sweepAngle * lo) % 360, sweepAngle: item.sweepAngle / count };
      const bulge = standaloneArcBulge(arc, a, b, reversed);
      if (bulge === undefined) throw new GeometryDomainError(precision);
      shape = bulgedQuadratic(a, b, bulge);
    } else {
      const half = radians / (2 * count);
      const weight = Math.cos(half);
      const radial = ellipseRelativePointAt(item, (lo + hi) / 2);
      const mid = (axis: "x" | "y") => roundLatticeRatio(
        lattice(item.center[axis]) * lattice(weight) + lattice(radial[axis]) * unit, lattice(weight));
      shape = createControlSpline([a, { x: mid("x"), y: mid("y") }, b], 2, { weights: [1, weight, 1] });
      const dip = 2 * Math.sin(half / 2) ** 2;
      expectedSagitta(shape, { x: lattice(radial.x * dip), y: lattice(radial.y * dip) });
    }
    return { shape, source: [from, to], sourceSegment, conicWeight: shape.weights[1] };
  });
}

function nativePieces(source: Spline, reversed: boolean, perSpan: boolean): readonly Piece[] {
  const { kind, form, degree, controlPoints, weights, knots } = source;
  const geometry: Spline = { kind, form, degree, controlPoints, weights, knots };
  const [start, end] = splineDomain(geometry);
  const fromDomain = (a: number, b: number): Piece => ({
    shape: a === start && b === end && knots[0] === start && knots.at(-1) === end
      ? geometry : splineSubcurve(geometry, a, b),
    source: reversed ? [b, a] : [a, b],
    reversed,
  });
  if (!perSpan) return [fromDomain(start, end)];
  const spans = splineSpans(geometry);
  return (reversed ? spans.toReversed() : spans).map(span => fromDomain(span.start, span.end));
}

export class DisconnectedSplineJoinError extends GeometryDomainError {}

export function nativeSplineJoinEndpoints(source: Spline): readonly [Point, Point] {
  const spans = splineSpans(source);
  for (const [index, span] of spans.entries()) {
    if (!span.breakBefore) continue;
    const before = exactSplineBezierPatch(source, spans[index - 1]).at(-1)!;
    const after = exactSplineBezierPatch(source, span)[0];
    if (!sameExactBezierPoint(before, after)) {
      throw new DisconnectedSplineJoinError("Join requires a contiguous spline member. Break the disconnected spline into separate paths first.");
    }
  }
  const convert = ({ x, y, w }: ReturnType<typeof exactSplineBezierPatch>[number]): Point =>
    ({ x: roundLatticeRatio(x, w), y: roundLatticeRatio(y, w) });
  const first = exactSplineBezierPatch(source, spans[0]);
  const last = spans.length === 1 ? first : exactSplineBezierPatch(source, spans.at(-1)!);
  return [convert(first[0]), convert(last.at(-1)!)];
}

function piecesOf({ source, start, end, reversed }: SplineJoinMember): readonly Piece[] {
  if (source.kind === "line") return [linePiece(start, end, reversed)];
  if (source.kind === "spline") return nativePieces(source, reversed, false);
  if (source.kind !== "polyline") return conicPieces(source, start, end, reversed);
  const edges = polylineSegments(source);
  return (reversed ? edges.toReversed() : edges).flatMap((edge, i) => {
    const index = reversed ? edges.length - i - 1 : i;
    const a = i === 0 ? start : reversed ? edge.end : edge.start;
    const b = i === edges.length - 1 ? end : reversed ? edge.start : edge.end;
    return edge.kind === "line" ? [linePiece(a, b, reversed, index)] : conicPieces(edge, a, b, reversed, index);
  });
}

export function assembleNativeSpline(members: readonly SplineJoinMember[], closed: boolean) {
  const degree = members.reduce((highest, { source }) => Math.max(highest,
    source.kind === "spline" ? source.degree : source.kind === "line" ||
      (source.kind === "polyline" && source.vertices.slice(0, -1).every(vertex => !vertex.bulge)) ? 1 : 2), 1);
  const frames: Spline[] = [];
  const intervals: SplineJoinInterval[] = [];
  const fit = (id: string, piece: Piece, offset: number) => {
    const raised = piece.shape.degree === degree ? piece.shape : planSplineEdit(piece.shape, { kind: "elevate", degree }).spline;
    const output = [offset, offset + 1] as const;
    const frame = splineAffineFrame(raised, ...output, piece.reversed);
    const interval: SplineJoinInterval = { sourceId: id, source: piece.source, output,
      parameterization: piece.conicWeight === undefined ? "affine" : "rational-angle",
      ...(piece.sourceSegment === undefined ? {} : { sourceSegment: piece.sourceSegment }),
      ...(piece.conicWeight === undefined ? {} : { conicWeight: piece.conicWeight }) };
    return { frame, interval };
  };
  for (const member of members) {
    let prepared: ReturnType<typeof fit>[];
    try {
      prepared = piecesOf(member).map((piece, index) => fit(member.source.id, piece, frames.length + index));
    } catch (error) {
      if (!(error instanceof GeometryDomainError) || member.source.kind !== "spline") throw error;
      prepared = nativePieces(member.source, member.reversed, true)
        .map((piece, index) => fit(member.source.id, piece, frames.length + index));
    }
    for (const { frame, interval } of prepared) {
      if (frames.length && !samePoint(frames.at(-1)!.controlPoints.at(-1)!, frame.controlPoints[0])) {
        throw new GeometryDomainError("Join cannot produce a common rational endpoint without moving the spline member.");
      }
      frames.push(frame);
      intervals.push(interval);
    }
  }
  const controlPoints = frames.flatMap(frame => frame.controlPoints);
  const weights = frames.flatMap(frame => frame.weights);
  const knots = frames.flatMap((frame, i) => i ? frame.knots.slice(degree + 1) : frame.knots);
  const normals = members.flatMap(({ source }) => source.kind === "spline" && source.exchange?.normalZ !== undefined
    ? [{ id: source.id, normalZ: source.exchange.normalZ }] : []);
  const planeNormalConflict = new Set(normals.map(({ normalZ }) => normalZ)).size > 1 ? normals : [];
  const shape = createControlSpline(controlPoints, degree, { form: closed ? "closed" : "open", knots, weights });
  const lostSplineData = members.flatMap(({ source }) => {
    if (source.kind !== "spline") return [];
    const exchange = source.exchange;
    const authoredFit = source.fit !== undefined;
    const importedFit = hasSplineFitData({ ...source, fit: undefined });
    const { knotTolerance, controlTolerance } = exchange ?? {};
    return authoredFit || importedFit || knotTolerance !== undefined || controlTolerance !== undefined
      ? [{ id: source.id, authoredFit, importedFit, knotTolerance, controlTolerance }] : [];
  });
  return {
    shape: !planeNormalConflict.length && normals[0] ? { ...shape, exchange: { fitPoints: [], normalZ: normals[0].normalZ } } : shape,
    intervals, lostSplineData, planeNormalConflict,
  };
}
