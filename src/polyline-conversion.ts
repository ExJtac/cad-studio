import { encloseLatticeLength, exactDelta, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { arcEndpoints, samePoint } from "./geometry.ts";
import { bulgeThroughArms } from "./polyline-draft.ts";
import { polylineArcFromBulge, standaloneArcBulge, straightPolyline, type Polyline, type PolylineVertex } from "./polyline.ts";
import { exactSplineBezierPatch, splineSpans, type ExactBezierPole, type Spline } from "./spline.ts";

export type PolylineConversionSource = Extract<Shape, { kind: "spline" | "line" | "arc" }>;
export type PolylineConversionOptions = Readonly<{ mode?: "line" | "arc"; precision?: number; tolerance?: number }>;
export type PolylineConversionRequest = PolylineConversionOptions & Readonly<{ source?: "keep" | "replace" }>;

export type SplineConversionInterval = Readonly<{
  span: readonly [number, number];
  /** Subinterval [part / 2^depth, (part + 1) / 2^depth] within the original span. */
  part: bigint;
  depth: number;
}> & (
  | Readonly<{ kind: "constant" | "vertex"; pathIndex: number; vertexIndex: number }>
  | Readonly<{ kind: "segment"; pathIndex: number; segmentIndex: number }>
);
export type PolylineConversionPlan = Readonly<{
  polylines: readonly Polyline[];
  /** Exact drawing-unit allowance expressed on the binary64 lattice. */
  toleranceUnits?: bigint;
  intervals: readonly SplineConversionInterval[];
}>;

const unit = lattice(1);
const dot = (a: ReturnType<typeof exactDelta>, b: ReturnType<typeof exactDelta>) => a.x * b.x + a.y * b.y;
const conversionBudget = 65536;
const precisionFailure = "Polyline conversion cannot certify this curve at available coordinate precision. Try a larger tolerance or move the drawing nearer the origin.";
const budgetFailure = "Polyline conversion exhausted its proof budget (65,536 output segments, 256 subdivision levels). Use a larger conversion tolerance or split the source curve.";

function conversionTolerance(spline: Spline, precision: number, tolerance?: number): bigint {
  if (tolerance !== undefined) return lattice(tolerance);
  const first = spline.controlPoints[0];
  let minX = lattice(first.x);
  let maxX = minX;
  let minY = lattice(first.y);
  let maxY = minY;
  for (const point of spline.controlPoints) {
    const x = lattice(point.x);
    const y = lattice(point.y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const [diagonal] = encloseLatticeLength((maxX - minX) ** 2n + (maxY - minY) ** 2n, 1n, unit);
  const budget = diagonal * lattice(2 ** (-4 - precision / 4)) / (unit * unit);
  if (budget <= 0n) throw new GeometryDomainError(precisionFailure);
  return budget;
}

const binomial = Array.from({ length: 26 }, (_, degree) => {
  const coefficients = [1n];
  for (let i = 1; i <= degree; i++) coefficients.push(coefficients[i - 1] * BigInt(degree + 1 - i) / BigInt(i));
  return coefficients;
});

function pointOf({ x, y, w }: ExactBezierPole): Point {
  return { x: roundLatticeRatio(x, w), y: roundLatticeRatio(y, w) };
}

function samePole(a: ExactBezierPole, b: ExactBezierPole): boolean {
  return a.x * b.w === b.x * a.w && a.y * b.w === b.y * a.w;
}

function midpointSubdivision(patch: readonly ExactBezierPole[]): readonly [readonly ExactBezierPole[], readonly ExactBezierPole[]] {
  const left: ExactBezierPole[] = [];
  const right: ExactBezierPole[] = [];
  let row = patch;
  const degree = patch.length - 1;
  for (let i = degree; i >= 0; i--) {
    const scaled = ({ x, y, w }: ExactBezierPole) => ({ x: x << BigInt(i), y: y << BigInt(i), w: w << BigInt(i) });
    left.push(scaled(row[0]));
    right.push(scaled(row.at(-1)!));
    row = row.slice(1).map(({ x, y, w }, j) => ({ x: x + row[j].x, y: y + row[j].y, w: w + row[j].w }));
  }
  return [left, right.reverse()];
}

function outputBezier(start: Point, end: Point, bulge: number): readonly ExactBezierPole[] {
  const a = { x: lattice(start.x), y: lattice(start.y), w: 1n };
  const b = { x: lattice(end.x), y: lattice(end.y), w: 1n };
  if (!bulge) return [a, b];
  const h = lattice(bulge);
  const outer = 2n * (unit * unit + h * h);
  const weight = unit * unit - h * h;
  const skew = 2n * unit * h;
  return [
    { x: a.x * outer, y: a.y * outer, w: outer },
    { x: weight * (a.x + b.x) + skew * (b.y - a.y), y: weight * (a.y + b.y) - skew * (b.x - a.x), w: 2n * weight },
    { x: b.x * outer, y: b.y * outer, w: outer },
  ];
}

function certificatesMatch(source: readonly ExactBezierPole[], output: readonly ExactBezierPole[], budget: bigint): boolean {
  const p = source.length - 1;
  const q = output.length - 1;
  for (let k = 0; k <= p + q; k++) {
    let x = 0n;
    let y = 0n;
    let w = 0n;
    for (let i = Math.max(0, k - q); i <= Math.min(p, k); i++) {
      const s = source[i];
      const o = output[k - i];
      const coefficient = binomial[p][i] * binomial[q][k - i];
      x += coefficient * (s.x * o.w - o.x * s.w);
      y += coefficient * (s.y * o.w - o.y * s.w);
      w += coefficient * s.w * o.w;
    }
    // Bernstein product coefficients share a positive factor 1/C(p+q,k).
    // The quotient is a convex combination of these Cartesian differences.
    if (x * x + y * y > (budget * w) ** 2n) return false;
  }
  return true;
}

function advancesAlongChord(source: readonly ExactBezierPole[], chord: ReturnType<typeof exactDelta>): boolean {
  return source.every((pole, i) => i === 0 || dot(chord, {
    x: pole.x * source[i - 1].w - source[i - 1].x * pole.w,
    y: pole.y * source[i - 1].w - source[i - 1].y * pole.w,
  }) >= 0n);
}

function endpointInside(pole: ExactBezierPole, point: Point, budget: bigint): boolean {
  const x = pole.x - lattice(point.x) * pole.w;
  const y = pole.y - lattice(point.y) * pole.w;
  return x * x + y * y <= (budget * pole.w) ** 2n;
}

function collinearSource(source: readonly ExactBezierPole[]): boolean {
  const a = source[0];
  const b = source.at(-1)!;
  const x = b.x * a.w - a.x * b.w;
  const y = b.y * a.w - a.y * b.w;
  return source.every(pole => x * (pole.y * a.w - a.y * pole.w) === y * (pole.x * a.w - a.x * pole.w));
}

function lineCertificate(source: readonly ExactBezierPole[], start: Point, end: Point, budget: bigint): boolean {
  const direction = exactDelta(end, start);
  const length = dot(direction, direction);
  const a = { x: lattice(start.x), y: lattice(start.y) };
  return source.every(pole => {
    const arm = { x: pole.x - a.x * pole.w, y: pole.y - a.y * pole.w };
    const station = dot(direction, arm);
    const square = (budget * pole.w) ** 2n;
    if (station < 0n) return dot(arm, arm) <= square;
    if (station > length * pole.w) {
      const relative = { x: arm.x - direction.x * pole.w, y: arm.y - direction.y * pole.w };
      return dot(relative, relative) <= square;
    }
    return (direction.x * arm.y - direction.y * arm.x) ** 2n <= square * length;
  });
}

function splinePolylines(spline: Spline, mode: "line" | "arc", budget: bigint, closingSplit = false): PolylineConversionPlan {
  const paths: PolylineVertex[][] = [];
  const collapsed: ("constant" | "vertex" | undefined)[] = [];
  const intervals: SplineConversionInterval[] = [];
  let path: PolylineVertex[] = [];
  let first: ExactBezierPole | undefined;
  let last: ExactBezierPole | undefined;
  let count = 0;
  let assignedVertex: "constant" | "vertex" | undefined;
  let firstPathTouchesSeam = false;
  let gapCount = 0;
  function finishPath() {
    if (!path.length && !assignedVertex) return;
    collapsed.push(path.length ? undefined : assignedVertex);
    path.push({ point: pointOf(last!), bulge: 0 });
    if (!paths.length && !gapCount) firstPathTouchesSeam = true;
    paths.push(path);
    path = [];
    assignedVertex = undefined;
  }
  for (const span of splineSpans(spline)) {
    const patch = exactSplineBezierPatch(spline, span);
    first ??= patch[0];
    if (last && !samePole(last, patch[0])) {
      finishPath();
      gapCount++;
    }
    last = patch.at(-1)!;
    const pending = [{ patch, depth: 0, part: 0n }];
    while (pending.length) {
      const { patch: source, depth, part } = pending.pop()!;
      const domain = { span: [span.start, span.end] as const, depth, part };
      if (++count > conversionBudget * 2) throw new GeometryDomainError(budgetFailure);
      const start = pointOf(source[0]);
      const end = pointOf(source.at(-1)!);
      if (!endpointInside(source[0], start, budget) || !endpointInside(source.at(-1)!, end, budget)) {
        throw new GeometryDomainError(precisionFailure);
      }
      if (source.every(pole => samePole(pole, source[0]))) {
        intervals.push({ ...domain, kind: "constant", pathIndex: paths.length, vertexIndex: path.length });
        assignedVertex ??= "constant";
        continue;
      }
      const subdivide = ([left, right]: ReturnType<typeof midpointSubdivision>) => {
        if (depth >= 256) throw new GeometryDomainError(budgetFailure);
        pending.push({ patch: right, depth: depth + 1, part: part * 2n + 1n }, { patch: left, depth: depth + 1, part: part * 2n });
      };
      const accept = (bulge: number) => {
        intervals.push({ ...domain, kind: "segment", pathIndex: paths.length, segmentIndex: path.length });
        path.push({ point: start, bulge });
      };
      const coincident = samePoint(start, end);
      if (coincident && source.every(pole => endpointInside(pole, start, budget))) {
        intervals.push({ ...domain, kind: "vertex", pathIndex: paths.length, vertexIndex: path.length });
        assignedVertex = "vertex";
        continue;
      }
      const chord = exactDelta(end, start);
      if (!coincident && (!closingSplit || path.length || depth >= 2) && advancesAlongChord(source, chord)) {
        if (mode === "line" && lineCertificate(source, start, end, budget)) {
          accept(0);
          continue;
        }
        if (mode === "arc") {
          if (collinearSource(source) && lineCertificate(source, start, end, budget)) {
            accept(0);
            continue;
          }
          const children = midpointSubdivision(source);
          const middle = children[0].at(-1)!;
          const arm = (point: Point) => ({ x: lattice(point.x) * middle.w - middle.x, y: lattice(point.y) * middle.w - middle.y });
          let bulge = 0;
          try {
            bulge = bulgeThroughArms(arm(start), arm(end));
            if (bulge !== 0 && Math.abs(bulge) < 1) polylineArcFromBulge(start, end, bulge);
          } catch (error) {
            if (!(error instanceof GeometryDomainError)) throw error;
            bulge = 0;
          }
          if (bulge !== 0 && Math.abs(bulge) < 1 && certificatesMatch(source, outputBezier(start, end, bulge), budget)) {
            accept(bulge);
            continue;
          }
          // Skipping the first split when an inflection's midpoint falls on
          // the chord would hide its two independently representable arcs.
          if ((depth > 0 || bulge !== 0) && lineCertificate(source, start, end, budget)) {
            accept(0);
            continue;
          }
          subdivide(children);
          continue;
        }
      }
      subdivide(midpointSubdivision(source));
    }
  }
  const lastPathTouchesSeam = path.length > 0 || assignedVertex !== undefined;
  finishPath();
  if (!paths.length) throw new GeometryDomainError("The spline has no nonconstant interval to convert.");
  if (paths.reduce((total, vertices) => total + vertices.length - 1, 0) > conversionBudget) {
    throw new GeometryDomainError(budgetFailure);
  }
  const cyclic = spline.form !== "open";
  if (cyclic && !samePole(first!, last!)) throw new GeometryDomainError("The declared closed spline has a gap at its evaluated seam.");
  if (cyclic && paths.length > 1 && lastPathTouchesSeam && firstPathTouchesSeam) {
    // The active knot-domain seam is not a geometric gap. Wrap the first
    // component through it, keeping each actual disconnected interval separate.
    const lastPath = paths.pop()!;
    const seam = lastPath.length - 1;
    const lastIndex = paths.length;
    paths[0] = [...lastPath.slice(0, -1), ...paths[0]];
    const lastCollapse = collapsed.pop();
    collapsed[0] = paths[0].length > 1 ? undefined
      : collapsed[0] === "constant" && lastCollapse === "constant" ? "constant" : "vertex";
    for (const [i, item] of intervals.entries()) {
      if (item.pathIndex === lastIndex) intervals[i] = { ...item, pathIndex: 0 };
      else if (item.pathIndex === 0) intervals[i] = item.kind === "segment"
        ? { ...item, segmentIndex: item.segmentIndex + seam } : { ...item, vertexIndex: item.vertexIndex + seam };
    }
  }
  if (collapsed.includes("constant")) {
    throw new GeometryDomainError("An isolated constant spline component cannot be represented as a polyline. Keep the spline or convert its nonconstant components separately.");
  }
  if (collapsed.includes("vertex")) {
    throw new GeometryDomainError("An entire spline path rounds to one vertex. Use coordinates that distinguish the path’s extent.");
  }
  if (!cyclic || gapCount > 0) {
    return { polylines: paths.map(vertices => ({ kind: "polyline", vertices, closed: false })), toleranceUnits: budget, intervals };
  }
  const vertices = paths[0].slice(0, -1);
  if (vertices.length < (vertices.some(vertex => vertex.bulge) ? 2 : 3)) {
    if (!closingSplit) return splinePolylines(spline, mode, budget, true);
    throw new GeometryDomainError("The closed spline cannot be encoded by distinct polyline vertices at these coordinates.");
  }
  return { polylines: [{ kind: "polyline", vertices, closed: true }], toleranceUnits: budget,
    intervals: intervals.map(item => item.kind !== "segment" && item.vertexIndex === vertices.length ? { ...item, vertexIndex: 0 } : item) };
}

export function planPolylineConversion(source: PolylineConversionSource, options: PolylineConversionOptions = {}): PolylineConversionPlan {
  const { mode = "line", precision = 10, tolerance } = options;
  if (mode !== "line" && mode !== "arc") throw new GeometryDomainError("Choose straight or circular-arc polyline segments.");
  if (!Number.isInteger(precision) || precision < 0 || precision > 99) throw new GeometryDomainError("Conversion precision must be an integer from 0 to 99.");
  if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance <= 0)) {
    throw new GeometryDomainError("Enter a positive finite conversion tolerance in drawing units.");
  }
  if (source.kind === "line") return { polylines: [straightPolyline([source.start, source.end], false)], intervals: [] };
  if (source.kind === "arc") {
    const [start, end] = arcEndpoints(source);
    const bulge = standaloneArcBulge(source, start, end);
    if (bulge === undefined) throw new GeometryDomainError("Polyline conversion cannot retain this arc’s radius and curvature at available coordinate precision.");
    return { polylines: [{ kind: "polyline", vertices: [{ point: start, bulge }, { point: end, bulge: 0 }], closed: false }], intervals: [] };
  }
  return splinePolylines(source, mode, conversionTolerance(source, precision, tolerance));
}

export function polylineConversion(source: PolylineConversionSource, options?: PolylineConversionOptions): readonly Polyline[] {
  return planPolylineConversion(source, options).polylines;
}
