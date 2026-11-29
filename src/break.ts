import { compareStations, nearestStation, numericEdgeParameter, pathEndpoint, slicePolyline, type Path, type Station } from "./path-slice.ts";
import type { ProjectableEdge as Edge } from "./curve-projection.ts";
import { normalizeAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { compareCoincidentSplineStations, nearestSplineStation, type SplineStation } from "./spline-projection.ts";
import { exactSplineBezierPatch, spliceSplineIntervals, splineDomain, splineSpans, splineSubcurve, type Spline, type SplineIntervalMapping } from "./spline.ts";
import { hasSplineFitData, independentFitExchange } from "./spline-edit.ts";
import { rationalCutFidelity, sameExactBezierPoint } from "./bernstein.ts";
import { ellipsePointAt, fullTurn, isFullEllipse, validateEllipse, type Ellipse } from "./ellipse.ts";
import { compareCoincidentEllipseStations, ellipseStationPhase, nearestEllipseStation, type EllipseStation } from "./ellipse-projection.ts";
import { polylineSegments } from "./polyline.ts";

const curvePrecision = Math.sqrt(Number.EPSILON);
const lengthBetween = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function pathFrom(shape: Shape): Path {
  switch (shape.kind) {
    case "line": return { edges: [shape], closed: false };
    case "polyline": return { edges: polylineSegments(shape), closed: shape.closed };
    case "arc": return { edges: [{ kind: "round", arc: shape }], closed: false };
    case "circle": return { edges: [{ kind: "round", arc: { ...shape, kind: "arc", startAngle: 0, sweepAngle: 360 } }], closed: true };
    default: throw new Error("Break requires a line, arc, circle, polyline, ellipse or spline.");
  }
}

export function projectBreakPoint(shape: Shape, point: Point): Point {
  if (shape.kind === "ellipse") return nearestEllipseStation(shape, point).point;
  if (shape.kind === "spline") return nearestSplineStation(shape, point).point;
  return nearestStation(pathFrom(shape), point, "Break").point;
}

function slice(path: Path, shape: Shape, from: Station, to: Station): Shape {
  if (shape.kind === "polyline") return slicePolyline(shape, path.edges, from, to, "Break");
  if (shape.kind === "line") return { kind: "line", start: from.point, end: to.point };
  if (shape.kind !== "arc" && shape.kind !== "circle") throw new Error("Unsupported Break path.");
  const original = (path.edges[0] as Extract<Edge,{kind:"round"}>).arc;
  const startAngle = normalizeAngle(original.startAngle + original.sweepAngle * numericEdgeParameter(from.parameter));
  const sweepAngle = ((to.index - from.index) + (numericEdgeParameter(to.parameter) - numericEdgeParameter(from.parameter))) * original.sweepAngle;
  const arc: Arc = { kind: "arc", center: original.center, radius: original.radius, startAngle, sweepAngle };
  const tolerance = Math.min(2, sweepAngle * Math.PI / 180) * original.radius * curvePrecision;
  if (!(sweepAngle > 0 && sweepAngle < 360) || samePoint(arcPointAt(arc, 0), arcPointAt(arc, 1)) ||
      lengthBetween(arcPointAt(arc, 0), from.point) > tolerance || lengthBetween(arcPointAt(arc, 1), to.point) > tolerance) {
    throw new Error("Break cannot retain the sliced arc at this precision. Try more widely spaced cuts.");
  }
  return arc;
}

type SplineBreakResult = Readonly<{
  pieces: readonly Spline[];
  projectedPoints: readonly Point[];
  stations: readonly SplineStation[];
  intervals: readonly (readonly SplineIntervalMapping[])[];
  changed: boolean;
  removedFitData?: true;
  removedExchangeTolerances?: true;
}>;

export function breakSplineGeometry(spline: Spline, first: Point, second?: Point): SplineBreakResult {
  const closed = spline.form !== "open";
  if (closed && !second) throw new Error("Break at Point requires an open line, arc, polyline, elliptical arc or spline.");
  const a = nearestSplineStation(spline, first);
  const b = second && !samePoint(first, second) ? nearestSplineStation(spline, second) : a;
  const stations = second ? [a, b] : [a];
  const projectedPoints = stations.map(item => item.point);
  const [start, end] = splineDomain(spline);
  const metadata = independentFitExchange(spline);
  const trim = (u: number, v: number) => ({ ...splineSubcurve(spline, u, v), ...metadata });
  const unchanged = (): SplineBreakResult => ({
    pieces: [spline], projectedPoints, stations, intervals: [[{ source: [start, end], output: [start, end] }]], changed: false,
  });
  const committed = (pieces: readonly Spline[], intervals: SplineBreakResult["intervals"]): SplineBreakResult => ({
    pieces, projectedPoints, stations, intervals, changed: true, ...(hasSplineFitData(spline) ? { removedFitData: true } : {}),
    ...(spline.exchange?.controlTolerance !== undefined || spline.exchange?.knotTolerance !== undefined ? { removedExchangeTolerances: true } : {}),
  });
  const scope = (u: number, v: number): readonly SplineIntervalMapping[] => [{ source: [u, v], output: [u, v] }];
  if (a.parameter === b.parameter && !samePoint(a.point, b.point)) {
    throw new Error("The break points are on opposite sides of one discontinuous knot. Choose two distinct parameter locations.");
  }
  if (!closed && a.parameter === b.parameter && compareCoincidentSplineStations(a, b) !== "same") {
    throw new Error("The projected spline cuts cannot be distinguished at available knot precision. Choose more widely spaced cuts.");
  }
  if (closed) {
    if (a.parameter === b.parameter || (a.parameter === start && b.parameter === end) || (a.parameter === end && b.parameter === start)) {
      throw new Error("Choose two different projected points to break a closed path.");
    }
    if (b.parameter < a.parameter) return committed([trim(b.parameter, a.parameter)], [scope(b.parameter, a.parameter)]);
    if (a.parameter === start) return committed([trim(b.parameter, end)], [scope(b.parameter, end)]);
    if (b.parameter === end) return committed([trim(start, a.parameter)], [scope(start, a.parameter)]);
    if (spline.form === "closed") {
      const spans = splineSpans(spline);
      const before = exactSplineBezierPatch(spline, spans.at(-1)!).at(-1)!;
      const after = exactSplineBezierPatch(spline, spans[0])[0];
      if (!sameExactBezierPoint(before, after)) {
        throw new Error("The closed spline’s one-sided seam positions differ. Choose a retained interval that does not cross the seam.");
      }
    }
    const wrapped = spliceSplineIntervals(trim(b.parameter, end), trim(start, a.parameter), lattice(end) - lattice(start));
    return committed([{ ...wrapped.spline, ...metadata }], [wrapped.intervals]);
  }
  const from = Math.min(a.parameter, b.parameter);
  const to = Math.max(a.parameter, b.parameter);
  if (from === to && (from === start || from === end)) return unchanged();
  const pieces: Spline[] = [];
  const intervals: (readonly SplineIntervalMapping[])[] = [];
  if (start < from) {
    pieces.push(trim(start, from));
    intervals.push(scope(start, from));
  }
  if (to < end) {
    pieces.push(trim(to, end));
    intervals.push(scope(to, end));
  }
  return committed(pieces, intervals);
}

type EllipseBoundary = Readonly<{ phase: bigint; point: Point; pick: Point }>;
const ellipseTurn = lattice(fullTurn);
const ellipseSlicePrecision = "Break cannot retain the sliced ellipse at this precision. Choose more widely spaced cuts.";

function ellipseSlice(ellipse: Ellipse, start: EllipseBoundary, end: EllipseBoundary) {
  const phase = start.phase % ellipseTurn;
  const shape = { ...ellipse, startParameter: roundLatticeRatio(phase, 1n),
    sweepParameter: roundLatticeRatio(end.phase - start.phase, 1n) };
  if (!(shape.startParameter < fullTurn && shape.sweepParameter > 0 && shape.sweepParameter < fullTurn)) {
    throw new GeometryDomainError(ellipseSlicePrecision);
  }
  const startPoint = ellipsePointAt(shape, 0);
  const endPoint = ellipsePointAt(shape, 1);
  if (samePoint(startPoint, endPoint) || !ellipseBoundaryFidelity(startPoint, start) || !ellipseBoundaryFidelity(endPoint, end)) {
    throw new GeometryDomainError(ellipseSlicePrecision);
  }
  validateEllipse(shape);
  return shape;
}

function ellipseBoundaryFidelity(actual: Point, expected: EllipseBoundary): boolean {
  return Number.isFinite(actual.x) && Number.isFinite(actual.y) &&
    rationalCutFidelity({ x: lattice(actual.x), y: lattice(actual.y), w: 1n },
      [{ x: lattice(expected.point.x), y: lattice(expected.point.y), w: 1n }],
      lattice(expected.pick.x), lattice(expected.pick.y));
}

export function breakEllipseGeometry(ellipse: Ellipse, first: Point, second?: Point) {
  const closed = isFullEllipse(ellipse);
  if (closed && !second) throw new Error("Break at Point requires an open elliptical arc.");
  const a = nearestEllipseStation(ellipse, first);
  const b = second && !samePoint(first, second) ? nearestEllipseStation(ellipse, second) : a;
  const stations = second ? [a, b] : [a];
  const projectedPoints = stations.map(item => item.point);
  const cut = (station: EllipseStation, pick: Point): EllipseBoundary => ({
    phase: ellipseStationPhase(station), point: station.point, pick,
  });
  const x = cut(a, first);
  const y = cut(b, second ?? first);
  const boundary = (fraction: 0 | 1): EllipseBoundary => {
    const point = ellipsePointAt(ellipse, fraction);
    return { phase: lattice(ellipse.startParameter) + BigInt(fraction) * lattice(ellipse.sweepParameter), point, pick: point };
  };
  const start = boundary(0);
  const end = boundary(1);
  const same = x.phase === y.phase;
  if ((same && compareCoincidentEllipseStations(a, b) !== "same") || (!same && samePoint(x.point, y.point))) {
    throw new GeometryDomainError("The projected elliptical cuts cannot be distinguished at available parameter precision. Choose more widely spaced cuts.");
  }
  if (closed && same) throw new Error("Choose two different projected points to break a closed path.");
  const unchanged = same && (x.phase === start.phase || x.phase === end.phase);
  const [low, high] = x.phase <= y.phase ? [x, y] : [y, x];
  const retained: [EllipseBoundary, EllipseBoundary][] = closed
    ? [[y, x.phase > y.phase ? x : { ...x, phase: x.phase + ellipseTurn }]]
    : unchanged ? [[start, end]] : [
      ...(start.phase < low.phase ? [[start, low] as [EllipseBoundary, EllipseBoundary]] : []),
      ...(high.phase < end.phase ? [[high, end] as [EllipseBoundary, EllipseBoundary]] : []),
    ];
  const pieces = unchanged ? [ellipse] : retained.map(([from, to]) => ellipseSlice(ellipse, from, to));
  const intervals = retained.map(([from, to], index) => ({
    source: [from, to].map(value => roundLatticeRatio(value.phase, 1n)),
    output: [pieces[index].startParameter, pieces[index].startParameter + pieces[index].sweepParameter],
  }));
  return { pieces, intervals, projectedPoints, stations, changed: !unchanged };
}

export function breakGeometry(shape: Shape, first: Point, second?: Point) {
  if (shape.kind === "ellipse") return breakEllipseGeometry(shape, first, second);
  if (shape.kind === "spline") return breakSplineGeometry(shape, first, second);
  const path = pathFrom(shape);
  if (path.closed && !second) throw new Error("Break at Point requires an open line, arc, polyline, elliptical arc or spline.");
  const a = nearestStation(path, first, "Break");
  const b = second ? nearestStation(path, second, "Break") : a;
  const projectedPoints = second ? [a.point, b.point] : [a.point];
  const comparison = compareStations(a, b);
  if (comparison && samePoint(a.point, b.point)) {
    throw new Error("The projected break points cannot be distinguished at this precision. Choose more widely spaced cuts.");
  }

  if (path.closed) {
    if (!comparison) throw new Error("Choose two different projected points to break a closed path.");
    const end = comparison > 0 ? a : { ...a, index: a.index + path.edges.length };
    return { pieces: [slice(path, shape, b, end)], projectedPoints, changed: true };
  }

  const from = comparison > 0 ? b : a;
  const to = comparison > 0 ? a : b;
  const start = pathEndpoint(path, false);
  const end = pathEndpoint(path, true);
  if (comparison === 0 && (compareStations(from, start) === 0 || compareStations(from, end) === 0)) {
    return { pieces: [shape], projectedPoints, changed: false };
  }
  const pieces: Shape[] = [];
  if (compareStations(start, from) < 0) pieces.push(slice(path, shape, start, from));
  if (compareStations(to, end) < 0) pieces.push(slice(path, shape, to, end));
  return { pieces, projectedPoints, changed: true };
}
