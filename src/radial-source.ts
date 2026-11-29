import { alongAxis, checkRadialExtent, cross, dot, roundoff } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import type { ArcOutline } from "./geometry.ts";
import { canonicalPolylineArc, CanonicalPolylineArcError, polylineArcFromBulge, polylineArcPoint } from "./polyline.ts";

export type CurvedDimensionSource =
  | Readonly<{ kind: "arc"; center: Point; radius: number; startAngle: number; signedSweepAngle: number }>
  | Readonly<{ kind: "polyline-arc"; start: Point; end: Point; bulge: number }>;

export type RadialSource = Readonly<{ kind: "circle"; center: Point; radius: number }> | CurvedDimensionSource;

export function snapshotRadialSource<Source extends RadialSource>(source: Source): Source {
  return source.kind === "polyline-arc" ? {...source,start:{...source.start},end:{...source.end}}
    : {...source,center:{...source.center}};
}

export type RadialExtensionStyle = Readonly<{ enabled: boolean; gap: number }>;

type ArcSupport = Readonly<{
  ccwStart: number;
  ccwEnd: number;
  sweep: number;
  startRay: Point;
  endRay: Point;
  start: Point;
  end: Point;
  sourceStartsAtCcwStart: boolean;
}>;
type RadialFrame = Readonly<{ center: Point; radius: number; span?: ArcSupport }>;
export const defaultRadialExtension: RadialExtensionStyle = Object.freeze({ enabled: true, gap: 0 });
const precision = Math.sqrt(Number.EPSILON);
const angleUncertainty = roundoff * 360;
const extensionPrecisionError = "The radial arc extension or its gap cannot be represented at these coordinates. Adjust the placement or gap.";

const anglePoint = (center: Point, radius: number, angle: number) => alongAxis(center, angleComponents(angle), radius);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const signedTurn = (from: Point, to: Point) => Math.atan2(cross(from,to),dot(from,to))*(180/Math.PI);
const rayAngle = ({x,y}: Point) => normalizeAngle(Math.atan2(y,x)*(180/Math.PI));

function endpointRay(point: Point, center: Point): Point {
  const x = point.x-center.x;
  const y = point.y-center.y;
  const length = Math.hypot(x,y);
  if (!(length > 0) || !Number.isFinite(length)) throw new Error("Radial source endpoint direction cannot be represented.");
  return {x:x/length,y:y/length};
}

export function radialSourceWitnesses(source: RadialSource): readonly Point[] {
  const frame = radialSourceFrame(source);
  if (!frame.span) return [frame.center];
  const { span, center, radius } = frame;
  const [start,end] = span.sourceStartsAtCcwStart ? [span.start,span.end] : [span.end,span.start];
  const middle = source.kind === "polyline-arc"
    ? polylineArcFromBulge(source.start,source.end,source.bulge).midpoint
    : anglePoint(center,radius,span.ccwStart+span.sweep/2);
  return [center,start,middle,end];
}

type SourceProject = (point: Point) => Point;
type SourceAngle = (angle: number) => number;

export function transformRadialSource(
  source: CurvedDimensionSource, project: SourceProject, mapAngle: SourceAngle, factor: number, handedness: 1 | -1,
): CurvedDimensionSource;
export function transformRadialSource(
  source: RadialSource, project: SourceProject, mapAngle: SourceAngle, factor: number, handedness: 1 | -1,
): RadialSource;
export function transformRadialSource(
  source: RadialSource, project: (point: Point) => Point, mapAngle: (angle: number) => number, factor: number, handedness: 1 | -1,
): RadialSource {
  if (source.kind === "polyline-arc") {
    return {...source,start:project(source.start),end:project(source.end),bulge:source.bulge*handedness};
  }
  const round = {center:project(source.center),radius:source.radius*factor};
  return source.kind === "circle" ? {...source,...round} :
    {...source,...round,startAngle:mapAngle(source.startAngle),signedSweepAngle:source.signedSweepAngle*handedness};
}

export function radialSourceFrame(source: RadialSource): RadialFrame {
  if (source.kind === "circle") return { center: source.center, radius: source.radius };
  if (source.kind === "polyline-arc") {
    const segment = polylineArcFromBulge(source.start, source.end, source.bulge);
    try {
      const arc = canonicalPolylineArc(segment);
      const forward = source.bulge > 0;
      const [start,end] = forward ? [source.start,source.end] : [source.end,source.start];
      // The center/radius passed the standalone fidelity gate. Boundary rays
      // still come from the authored vertices, not center/angle reconstruction.
      const startRay = endpointRay(start,arc.center);
      const endRay = endpointRay(end,arc.center);
      const sweep = normalizeAngle(signedTurn(startRay,endRay));
      if (sweep === 0) throw new Error("Radial source endpoint directions cannot be distinguished.");
      return { center: arc.center, radius: arc.radius, span: {
        ccwStart:rayAngle(startRay),ccwEnd:rayAngle(endRay),sweep,startRay,endRay,start,end,sourceStartsAtCcwStart:forward,
      } };
    } catch (error) {
      if (!(error instanceof CanonicalPolylineArcError)) throw error;
      throw new Error("The dimension cannot preserve this polyline arc’s center and curvature. Choose a representable curved segment or adjust its bulge.", { cause: error });
    }
  }

  const { center, radius, startAngle, signedSweepAngle } = source;
  const sweep = Math.abs(signedSweepAngle);
  if (startAngle < 0 || startAngle >= 360 || !(sweep > 0 && sweep < 360)) {
    throw new Error("Radial arc source needs a start angle in [0°, 360°) and a nonzero signed sweep smaller than one turn.");
  }
  if (!(radius > 0)) throw new Error("Dimension radius must be positive and finite.");
  checkRadialExtent(center, radius);
  const forward = signedSweepAngle > 0;
  const traversalEnd = normalizeAngle(startAngle + signedSweepAngle);
  const ccwStart = forward ? startAngle : traversalEnd;
  const ccwEnd = forward ? traversalEnd : startAngle;
  const start = anglePoint(center, radius, ccwStart);
  const end = anglePoint(center, radius, ccwEnd);
  if (ccwStart === ccwEnd || distance(start, end) === 0) {
    throw new Error("Radial arc source endpoints cannot be represented at these coordinates.");
  }
  return {center,radius,span:{ccwStart,ccwEnd,sweep,start,end,startRay:angleComponents(ccwStart),
    endRay:angleComponents(ccwEnd),sourceStartsAtCcwStart:forward}};
}

export function curvedDimensionGeometry(source: CurvedDimensionSource) {
  const {center,radius,span} = radialSourceFrame(source);
  if (!span) throw new Error("Dimension source needs a finite arc span.");
  const segment = source.kind === "polyline-arc" ? polylineArcFromBulge(source.start,source.end,source.bulge) : undefined;
  const startAngle = source.kind === "arc" ? source.startAngle :
    span.sourceStartsAtCcwStart ? span.ccwStart : span.ccwEnd;
  const signedSweep = source.kind === "arc" ? source.signedSweepAngle : 4*Math.atan(source.bulge)*(180/Math.PI);
  const pointAt = (t: number) => segment ? polylineArcPoint(segment,t) : anglePoint(center,radius,startAngle+signedSweep*t);
  return {center,radius,startAngle,signedSweep,pointAt};
}

type Continuation = Readonly<{
  boundary: "start" | "end"; direction: -1 | 1; angle: number; tip: Point; uncertainty: number;
}>;

type RadialTip = Readonly<{ point: Point; direction: Point; boundaryUncertainty: number }>;

function continuation(span: ArcSupport, radial: RadialTip): Continuation | undefined {
  const {point:tip,direction,boundaryUncertainty} = radial;
  const startTurn = signedTurn(span.startRay,direction);
  const endTurn = signedTurn(span.endRay,direction);
  if (normalizeAngle(startTurn) <= span.sweep || Math.min(Math.abs(startTurn),Math.abs(endTurn)) <= boundaryUncertainty ||
      distance(tip,span.start) === 0 || distance(tip,span.end) === 0) return;
  const fromStart = normalizeAngle(-startTurn);
  const fromEnd = normalizeAngle(endTurn);
  const nearTie = Math.abs(fromStart - fromEnd) <= angleUncertainty;
  if (nearTie ? span.sourceStartsAtCcwStart : fromStart < fromEnd) {
    return {boundary:"start",direction:-1,angle:fromStart,tip,uncertainty:boundaryUncertainty};
  }
  return {boundary:"end",direction:1,angle:fromEnd,tip,uncertainty:boundaryUncertainty};
}

function makeExtension(frame: RadialFrame, span: ArcSupport, item: Continuation, gapRadians: number): ArcOutline {
  const { center, radius } = frame;
  const boundaryAngle = item.boundary === "start" ? span.ccwStart : span.ccwEnd;
  const boundary = span[item.boundary];
  const gapAngle = gapRadians * (180 / Math.PI);
  const startFromSource = normalizeAngle(boundaryAngle + item.direction * gapAngle);
  const gapPoint = gapRadians === 0 ? boundary : anglePoint(center, radius, startFromSource);
  const representChord = (a: Point, b: Point, radians: number) => {
    const target = radius * (2 * Math.sin(radians / 2));
    const actual = distance(a, b);
    if (!(target > 0) || !Number.isFinite(actual) || Math.abs(actual / target - 1) > precision) {
      throw new Error(extensionPrecisionError);
    }
    return actual;
  };
  if (gapRadians) representChord(boundary, gapPoint, gapRadians);
  const sweepAngle = item.angle - gapAngle;
  const chord = representChord(gapPoint, item.tip, sweepAngle * (Math.PI / 180));
  const startAngle = item.direction > 0 ? startFromSource : normalizeAngle(boundaryAngle - item.angle);
  const start = item.direction > 0 ? gapPoint : item.tip;
  const end = item.direction > 0 ? item.tip : gapPoint;
  if (normalizeAngle(startAngle + sweepAngle) === startAngle ||
      distance(start, anglePoint(center, radius, startAngle)) > chord * precision ||
      distance(end, anglePoint(center, radius, startAngle + sweepAngle)) > chord * precision) {
    throw new Error(extensionPrecisionError);
  }
  return { kind: "arc", center, radius, startAngle, sweepAngle, start, end };
}

export function radialArcExtensions(
  frame: RadialFrame, style: RadialExtensionStyle, tips: readonly RadialTip[],
): readonly ArcOutline[] {
  if (typeof style.enabled !== "boolean" || !Number.isFinite(style.gap) || style.gap < 0) {
    throw new Error("Radial arc extension gap must be finite and nonnegative.");
  }
  const { span, radius } = frame;
  if (!style.enabled || !span) return [];
  const gapRadians = style.gap / radius;
  const gapAngle = gapRadians * (180 / Math.PI);
  const gapUncertainty = 4 * Number.EPSILON * gapAngle;
  const continuations = new Map<Continuation["boundary"], Continuation>();
  for (const tip of tips) {
    const candidate = continuation(span,tip);
    if (!candidate || gapAngle >= candidate.angle) continue;
    // A gap authored as the whole continuation can round differently from
    // the angle recovered from placement. Consume only an unresolved residual.
    if (style.gap > 0 && candidate.angle-gapAngle <= candidate.uncertainty+gapUncertainty) continue;
    const previous = continuations.get(candidate.boundary);
    if (!previous || candidate.angle > previous.angle) continuations.set(candidate.boundary, candidate);
  }
  if (style.gap > 0 && gapRadians === 0 && continuations.size) throw new Error(extensionPrecisionError);
  return [...continuations.values()].map(item => makeExtension(frame, span, item, gapRadians));
}
