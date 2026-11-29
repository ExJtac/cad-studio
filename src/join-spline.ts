import { coordinateStep, exactDelta, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { angleComponents } from "./angles.ts";
import { sameExactBezierPoint } from "./bernstein.ts";
import type { Entity, Point } from "./cad.ts";
import { ellipsePointAt, ellipseRelativePointAt, type Ellipse } from "./ellipse.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineArcPoint, polylineSegments, standaloneArcBulge, type CurvedPolylineSegment, type Polyline } from "./polyline.ts";
import { hasSplineFitData, planSplineEdit } from "./spline-edit.ts";
import { createControlSpline, exactSplineBezierPatch, splineAffineFrame, splineDomain,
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

type RationalPoint = Readonly<{ x: bigint; y: bigint; w: bigint }>;

const exactPoint = ({ x, y }: Point): RationalPoint => ({ x: lattice(x), y: lattice(y), w: 1n });
const worldPoint = ({ x, y, w }: RationalPoint): Point => ({ x: roundLatticeRatio(x, w), y: roundLatticeRatio(y, w) });
const pointDifference = (a: RationalPoint, b: RationalPoint): RationalPoint =>
  ({ x: a.x * b.w - b.x * a.w, y: a.y * b.w - b.y * a.w, w: a.w * b.w });

function bulgedControl(start: Point, end: Point, bulge: number) {
  const b = lattice(bulge);
  const numerator = unit * unit - b * b;
  const denominator = unit * unit + b * b;
  const weight = roundLatticeRatio(numerator * unit, denominator);
  const chord = exactDelta(end, start);
  const arm = { x: -chord.y, y: chord.x };
  const control = (axis: "x" | "y") => (lattice(start[axis]) + lattice(end[axis])) * numerator - 2n * unit * b * arm[axis];
  return { weight, pole: { x: control("x"), y: control("y"), w: 2n * numerator } };
}

function analyticControl(center: Point, relative: Point, weight = 1): RationalPoint {
  const w = lattice(weight);
  return { x: lattice(center.x) * w + lattice(relative.x) * unit,
    y: lattice(center.y) * w + lattice(relative.y) * unit, w };
}

function verifyConicFrame(frame: Spline, reference: readonly [RationalPoint, RationalPoint, RationalPoint], midpoint: Point): void {
  const actual = frame.controlPoints.map(exactPoint);
  const scales = [pointDifference(reference[1], reference[0]), pointDifference(reference[2], reference[1])];
  const cell = (axis: "x" | "y") => 4n * lattice(Math.max(...frame.controlPoints.map(point => coordinateStep(point[axis]))));
  const within = (a: RationalPoint, b: RationalPoint, scale: RationalPoint, axis: "x" | "y") => {
    const delta = pointDifference(a, b);
    return (abs(delta[axis]) << 26n) * scale.w <= ((cell(axis) * scale.w << 26n) + abs(scale[axis])) * delta.w;
  };
  for (const axis of ["x", "y"] as const) {
    const scale = abs(scales[0][axis]) * scales[1].w >= abs(scales[1][axis]) * scales[0].w ? scales[0] : scales[1];
    // Corresponding Cartesian Bernstein poles use the same positive
    // weights. Their component enclosure consequently applies at every t.
    if (actual.some((pole, i) => !within(pole, reference[i], scale, axis))) throw new GeometryDomainError(precision);
    if (scales.some((tangent, i) => !within(pointDifference(actual[i + 1], actual[i]), tangent, tangent, axis))) {
      throw new GeometryDomainError(precision);
    }
    const w = lattice(frame.weights[1]);
    const midpointPole = {
      x: (actual[0].x + actual[2].x) * unit + 2n * actual[1].x * w,
      y: (actual[0].y + actual[2].y) * unit + 2n * actual[1].y * w,
      w: 2n * (unit + w),
    };
    if (!within(midpointPole, exactPoint(midpoint), scale, axis)) throw new GeometryDomainError(precision);
  }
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
    const oldStart = point(from);
    const oldEnd = point(to);
    const half = Math.abs(radians) / (2 * count);
    const centerFraction = (lo + hi) / 2;
    let ideal: readonly [RationalPoint, RationalPoint, RationalPoint];
    let weight: number;
    let control: Point;
    let sagitta: { x: bigint; y: bigint };
    if (curved) {
      const bulge = (count === 1 ? item.bulge : Math.tan(Math.atan(item.bulge) / count)) * (reversed ? -1 : 1);
      const reference = bulgedControl(oldStart, oldEnd, bulge);
      weight = reference.weight;
      ideal = [exactPoint(oldStart), reference.pole, exactPoint(oldEnd)];
      control = worldPoint(bulgedControl(a, b, bulge).pole);
      const old = exactDelta(oldEnd, oldStart);
      const encoded = lattice(bulge);
      sagitta = { x: old.y * encoded / (2n * unit), y: -old.x * encoded / (2n * unit) };
    } else {
      if (item.kind === "arc") {
        const arc = { ...item, startAngle: (item.startAngle + item.sweepAngle * lo) % 360, sweepAngle: item.sweepAngle / count };
        if (standaloneArcBulge(arc, a, b, reversed) === undefined) throw new GeometryDomainError(precision);
      }
      const relative = (fraction: number): Point => {
        if (item.kind === "ellipse") return ellipseRelativePointAt(item, fraction);
        const direction = angleComponents(item.startAngle + item.sweepAngle * fraction);
        return { x: direction.x * item.radius, y: direction.y * item.radius };
      };
      weight = Math.cos(half);
      const radial = relative(centerFraction);
      const center = analyticControl(item.center, radial, weight);
      ideal = [analyticControl(item.center, relative(from)), center, analyticControl(item.center, relative(to))];
      control = worldPoint(center);
      const dip = 2 * Math.sin(half / 2) ** 2;
      sagitta = { x: lattice(radial.x * dip), y: lattice(radial.y * dip) };
    }
    const shape = createControlSpline([a, control, b], 2, { weights: [1, weight, 1] });
    verifyConicFrame(shape, ideal, point(centerFraction));
    expectedSagitta(shape, sagitta);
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
