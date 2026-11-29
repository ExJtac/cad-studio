import { alongAxis, checkRadialExtent, coordinateStep, dot, exactDelta, finite, GeometryDomainError, lattice, lineFrame, midpoint, roundLatticeRatio, type LineFrame } from "./analytic.ts";
import { angleComponents, cardinalAngles, normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import type { PolylineWidth } from "./polyline-width.ts";

export type PolylineVertex = Readonly<{ point: Point; bulge: number; width?: PolylineWidth }>;
export type Polyline = Readonly<{ kind: "polyline"; vertices: readonly PolylineVertex[]; closed: boolean }>;

type ArcGeometry = Readonly<{ kind: "arc"; center: Point; radius: number; startAngle: number; sweepAngle: number }>;
export type CurvedPolylineSegment = Readonly<{
  kind: "arc"; start: Point; end: Point; bulge: number; arc: ArcGeometry;
  chord: LineFrame; midpoint: Point;
}>;
export type PolylineSegment = Readonly<{ kind: "line"; start: Point; end: Point }> | CurvedPolylineSegment;

const cachedSegments = new WeakMap<Polyline, readonly PolylineSegment[]>();
const chordPrecision = Math.sqrt(Number.EPSILON);
const differenceMagnitude = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

const unit = lattice(1);
type ChordLattice = Readonly<{ direction: ReturnType<typeof exactDelta>; sum: ReturnType<typeof exactDelta>; bulge: bigint }>;
const localFrames = new WeakMap<CurvedPolylineSegment, ChordLattice>();

function chordLattice(start: Point, end: Point, bulge: number): ChordLattice {
  return {
    direction: exactDelta(end, start),
    sum: { x: lattice(start.x) + lattice(end.x), y: lattice(start.y) + lattice(end.y) },
    bulge: lattice(bulge),
  };
}

function chordPoint(frame: ChordLattice, along: bigint, normal: bigint, denominator: bigint): Point {
  const { direction, sum } = frame;
  return {
    x: roundLatticeRatio(sum.x * denominator + 2n * (direction.x * along - direction.y * normal), 2n * denominator),
    y: roundLatticeRatio(sum.y * denominator + 2n * (direction.y * along + direction.x * normal), 2n * denominator),
  };
}

export function straightPolyline(points: readonly Point[], closed: boolean): Polyline {
  return { kind: "polyline", vertices: points.map(point => ({ point, bulge: 0 })), closed };
}

export function polylineArcFromBulge(start: Point, end: Point, bulge: number): CurvedPolylineSegment {
  if (!Number.isFinite(bulge) || bulge === 0) throw new GeometryDomainError("A curved polyline segment requires a finite nonzero bulge.");
  const chord = lineFrame({ start, end });
  const { length, axis } = chord;
  const quarter = length / 4;
  const signedSweep = 4 * Math.atan(bulge) * (180 / Math.PI);
  const sweepAngle = Math.abs(signedSweep);
  if (!(sweepAngle > 0 && sweepAngle < 360)) throw new GeometryDomainError("Polyline bulge sweep exceeds available angular precision.");

  const magnitude = Math.abs(bulge);
  const radius = finite(Math.max(length / 2, quarter * magnitude + quarter / magnitude));
  const middle = midpoint(start, end);
  const normal = { x: -axis.y, y: axis.x };
  const center = alongAxis(middle, normal, finite(quarter / bulge - quarter * bulge));
  const sagitta = finite(-bulge * (length / 2));
  if (radius <= 0 || sagitta === 0) {
    throw new GeometryDomainError("The polyline bulge curvature cannot be represented at these coordinates. Move it nearer the origin or use a representable bulge.");
  }
  const local = chordLattice(start, end, bulge);
  // The chord and bulge own the sagitta. The snap is a rounded projection
  // and may have less precision at a translated position.
  const apex = chordPoint(local, 0n, -local.bulge, 2n * unit);

  const first = bulge > 0 ? start : end;
  const startAngle = normalizeAngle(Math.atan2(first.y - center.y, first.x - center.x) * 180 / Math.PI);
  const arc = Object.freeze({ kind: "arc" as const, center: Object.freeze(center), radius, startAngle, sweepAngle });
  const segment = Object.freeze({ kind: "arc" as const, start, end, bulge, arc, chord: Object.freeze(chord), midpoint: Object.freeze(apex) });
  localFrames.set(segment, local);
  // Numeric range is determined by the actual chord-relative extrema, not unused supporting-circle points.
  polylineArcQuadrants(segment);
  return segment;
}

function rotatedChord(chord: ReturnType<typeof exactDelta>, bulge: bigint, unit: bigint, endpoint: 0 | 1) {
  // The common positive denominator of the rotation by 2 atan(b) cancels.
  const cosine = unit * unit - bulge * bulge;
  const sine = (endpoint === 0 ? -2n : 2n) * unit * bulge;
  return { x: cosine * chord.x - sine * chord.y, y: sine * chord.x + cosine * chord.y };
}

export function polylineSegmentTangent(segment: PolylineSegment, endpoint: 0 | 1) {
  const chord = exactDelta(segment.end, segment.start);
  if (segment.kind === "line") return chord;
  return rotatedChord(chord, lattice(segment.bulge), lattice(1), endpoint);
}

export function polylineTerminalCardinalUncertainty(segment: CurvedPolylineSegment): "x" | "y" | undefined {
  const chord = exactDelta(segment.end, segment.start);
  const bulge = lattice(segment.bulge);
  const magnitude = bulge < 0n ? -bulge : bulge;
  const step = lattice(coordinateStep(segment.bulge));
  const towardZero = (magnitude & (magnitude - 1n)) === 0n && step > 1n ? step / 2n : step;
  // Exact half-ULP endpoints in the doubled lattice, including the
  // asymmetric rounding cell at a power of two.
  const lower = rotatedChord(chord, 2n * bulge - (bulge > 0n ? towardZero : step), 2n * lattice(1), 1);
  const upper = rotatedChord(chord, 2n * bulge + (bulge > 0n ? step : towardZero), 2n * lattice(1), 1);
  const ownsExactTie = bulge % (2n * step) === 0n;
  const crossesZero = (a: bigint, b: bigint) => a * b < 0n || (ownsExactTie && a * b === 0n);
  if (crossesZero(lower.x, upper.x) && lower.y * upper.y > 0n) return "x";
  if (crossesZero(lower.y, upper.y) && lower.x * upper.x > 0n) return "y";
  return undefined;
}

export function polylineSegments(shape: Polyline): readonly PolylineSegment[] {
  const cached = cachedSegments.get(shape);
  if (cached) return cached;
  const segments: PolylineSegment[] = [];
  const count = shape.closed ? shape.vertices.length : shape.vertices.length - 1;
  for (let index = 0; index < count; index++) {
    const { point: start, bulge } = shape.vertices[index];
    const { point: end } = shape.vertices[(index + 1) % shape.vertices.length];
    segments.push(bulge === 0 ? Object.freeze({ kind: "line", start, end }) :
      polylineArcFromBulge(start, end, bulge));
  }
  const result = Object.freeze(segments);
  if (Object.isFrozen(shape)) cachedSegments.set(shape, result);
  return result;
}

export function polylineArcPoint(segment: CurvedPolylineSegment, parameter: number): Point {
  if (parameter === 0) return segment.start;
  if (parameter === 1) return segment.end;
  if (parameter === 0.5) return segment.midpoint;
  const frame = localFrames.get(segment) ?? chordLattice(segment.start, segment.end, segment.bulge);
  const turn = (2 * parameter - 1) * (2 * Math.atan(Math.abs(segment.bulge)));
  const sign = frame.bulge < 0n ? -1n : 1n;
  const magnitude = sign * frame.bulge;
  const radius = unit * unit + magnitude * magnitude;
  const sine = lattice(Math.sin(turn));
  const halfSine = lattice(Math.sin(turn / 2));
  // Work relative to the exact chord midpoint. The normal changes by
  // 2R sin²(turn/2), so shallow curvature does not subtract near-equals.
  const along = radius * sine * unit;
  const normal = sign * (2n * radius * halfSine * halfSine - 2n * magnitude * magnitude * unit * unit);
  return chordPoint(frame, along, normal, 4n * unit ** 3n * magnitude);
}

/** Inverse source-relative direction for the existing finite projection owner. */
export function polylineArcProjectParameter(segment: CurvedPolylineSegment, pick: Point): number | undefined {
  const { direction, sum, bulge } = localFrames.get(segment) ?? chordLattice(segment.start, segment.end, segment.bulge);
  const sign = bulge < 0n ? -1n : 1n;
  const arm = { x: 2n * lattice(pick.x) - sum.x, y: 2n * lattice(pick.y) - sum.y };
  const chordSquared = direction.x ** 2n + direction.y ** 2n;
  const scale = 2n * unit * sign * bulge;
  const along = (direction.x * arm.x + direction.y * arm.y) * scale;
  const radial = chordSquared * (unit * unit - bulge * bulge)
    - sign * (direction.x * arm.y - direction.y * arm.x) * scale;
  const absolute = (value: bigint) => value < 0n ? -value : value;
  const magnitude = absolute(along) > absolute(radial) ? absolute(along) : absolute(radial);
  if (magnitude === 0n) return;
  const turn = Math.atan2(roundLatticeRatio(along * unit, magnitude), roundLatticeRatio(radial * unit, magnitude));
  return 0.5 + turn / (4 * Math.atan(Math.abs(segment.bulge)));
}

export function polylineArcQuadrants(segment: CurvedPolylineSegment): readonly { point: Point; parameter: number }[] {
  const { axis } = segment.chord;
  const normal = { x: -axis.y, y: axis.x };
  const halfSweep = 2 * Math.atan(Math.abs(segment.bulge));
  return cardinalAngles.flatMap(angle => {
    const cardinal = angleComponents(angle);
    const turn = Math.atan2(dot(cardinal, axis), -Math.sign(segment.bulge) * dot(cardinal, normal));
    if (Math.abs(turn) > halfSweep) return [];
    const parameter = 0.5 + turn / (2 * halfSweep);
    return [{ point: polylineArcPoint(segment, parameter), parameter }];
  });
}

export class CanonicalPolylineArcError extends GeometryDomainError {}

export function canonicalPolylineArc(segment: CurvedPolylineSegment): ArcGeometry {
  try {
    return toCanonicalArc(segment);
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
    throw new CanonicalPolylineArcError(error.message, { cause: error });
  }
}

/** Encode a native CCW ARC as a bulge while checking its represented radius and curvature. */
export function standaloneArcBulge(arc: ArcGeometry, start: Point, end: Point, reversed = false): number | undefined {
  const magnitude = arc.sweepAngle === 180 ? 1 : Math.tan(arc.sweepAngle * Math.PI / 720);
  const bulge = reversed ? -magnitude : magnitude;
  const segment = polylineArcFromBulge(start, end, bulge);
  const sagitta = magnitude * (segment.chord.length / 2);
  const centerShift = differenceMagnitude(segment.arc.center, arc.center);
  if (Math.abs(segment.arc.radius / arc.radius - 1) > chordPrecision ||
      centerShift > arc.radius * chordPrecision || standaloneArcMidpointError(segment, arc) > sagitta * chordPrecision) return;
  return bulge;
}

export function standaloneArcMidpointError(segment: CurvedPolylineSegment, arc: ArcGeometry): number {
  const middleDirection = angleComponents(arc.startAngle + arc.sweepAngle / 2);
  const local = localFrames.get(segment) ?? chordLattice(segment.start, segment.end, segment.bulge);
  const radius = lattice(arc.radius);
  const localMiddleError = (axis: keyof Point, perpendicular: bigint) => roundLatticeRatio(
    (2n * lattice(arc.center[axis]) - local.sum[axis]) * unit +
      2n * radius * lattice(middleDirection[axis]) + perpendicular * local.bulge,
    2n * unit,
  );
  return Math.hypot(localMiddleError("x", -local.direction.y), localMiddleError("y", local.direction.x));
}

function toCanonicalArc(segment: CurvedPolylineSegment): ArcGeometry {
  const { arc, chord, bulge } = segment;
  const [first, last] = bulge > 0 ? [segment.start, segment.end] : [segment.end, segment.start];
  checkRadialExtent(arc.center, arc.radius);
  const endAngle = normalizeAngle(arc.startAngle + arc.sweepAngle);
  const derivedFirst = alongAxis(arc.center, angleComponents(arc.startAngle), arc.radius);
  const derivedLast = alongAxis(arc.center, angleComponents(endAngle), arc.radius);
  const middleError = standaloneArcMidpointError(segment, arc);
  const sagitta = Math.abs(bulge) * (chord.length / 2);
  const tolerance = chord.length * chordPrecision;
  if (arc.startAngle === endAngle || differenceMagnitude(derivedFirst, derivedLast) === 0 ||
      differenceMagnitude(first, derivedFirst) > tolerance ||
      differenceMagnitude(last, derivedLast) > tolerance ||
      middleError > sagitta * chordPrecision) {
    throw new GeometryDomainError("The standalone arc cannot preserve the polyline arc endpoints and curvature at these coordinates.");
  }
  return arc;
}
