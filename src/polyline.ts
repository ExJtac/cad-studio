import { alongAxis, checkRadialExtent, coordinateStep, dot, exactDelta, finite, GeometryDomainError, lattice, lineFrame, midpoint, type LineFrame } from "./analytic.ts";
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
  const apex = alongAxis(middle, normal, sagitta);
  const achieved = dot({ x: apex.x - middle.x, y: apex.y - middle.y }, normal);
  if (radius <= 0 || sagitta === 0 || !Number.isFinite(achieved) || Math.abs((achieved - sagitta) / sagitta) > chordPrecision) {
    throw new GeometryDomainError("The polyline bulge curvature cannot be represented at these coordinates. Move it nearer the origin or use a representable bulge.");
  }

  const first = bulge > 0 ? start : end;
  const startAngle = normalizeAngle(Math.atan2(first.y - center.y, first.x - center.x) * 180 / Math.PI);
  const arc = Object.freeze({ kind: "arc" as const, center: Object.freeze(center), radius, startAngle, sweepAngle });
  const segment = Object.freeze({ kind: "arc" as const, start, end, bulge, arc, chord: Object.freeze(chord), midpoint: Object.freeze(apex) });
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
  const { axis } = segment.chord;
  const turn = (2 * parameter - 1) * (2 * Math.atan(Math.abs(segment.bulge)));
  const along = segment.arc.radius * Math.sin(turn);
  const normal = Math.sign(segment.bulge) * segment.arc.radius * (2 * Math.sin(turn / 2) ** 2);
  return alongAxis(alongAxis(segment.midpoint, axis, along), { x: -axis.y, y: axis.x }, normal);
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

function toCanonicalArc(segment: CurvedPolylineSegment): ArcGeometry {
  const { arc, chord, bulge, midpoint } = segment;
  const [first, last] = bulge > 0 ? [segment.start, segment.end] : [segment.end, segment.start];
  checkRadialExtent(arc.center, arc.radius);
  const endAngle = normalizeAngle(arc.startAngle + arc.sweepAngle);
  const derivedFirst = alongAxis(arc.center, angleComponents(arc.startAngle), arc.radius);
  const derivedLast = alongAxis(arc.center, angleComponents(endAngle), arc.radius);
  const derivedMiddle = alongAxis(arc.center, angleComponents(arc.startAngle + arc.sweepAngle / 2), arc.radius);
  const sagitta = Math.abs(bulge) * (chord.length / 2);
  const tolerance = chord.length * chordPrecision;
  if (arc.startAngle === endAngle || differenceMagnitude(derivedFirst, derivedLast) === 0 ||
      differenceMagnitude(first, derivedFirst) > tolerance ||
      differenceMagnitude(last, derivedLast) > tolerance ||
      differenceMagnitude(midpoint, derivedMiddle) > sagitta * chordPrecision) {
    throw new GeometryDomainError("The standalone arc cannot preserve the polyline arc endpoints and curvature at these coordinates.");
  }
  return arc;
}
