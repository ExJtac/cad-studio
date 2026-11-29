import { checkRadialExtent, exactDelta, finite, GeometryDomainError, lattice, orientation, roundedLatticeLength, roundLatticeRatio } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import { circumcircleFacts } from "./circle.ts";
import { arcPointAt, type Arc } from "./geometry.ts";

export type ArcDefinition =
  | Readonly<{ kind: "3p"; start: Point; through: Point; end: Point }>
  | Readonly<{ kind: "center"; center: Point; start: Point; endDirection: Point; clockwise?: boolean }>
  | Readonly<{ kind: "angle"; center: Point; start: Point; angle: number }>
  | Readonly<{ kind: "chord"; center: Point; start: Point; chord: number }>;

type ExactVector = Readonly<{ x: bigint; y: bigint }>;
type ArcConstruction = Readonly<{ arc: Arc; logicalStart: Point; logicalEnd: Point; signedSweep: number }>;
const localFidelity = Math.sqrt(Number.EPSILON);
const precision = "The native arc cannot preserve this sweep and curvature at available coordinate precision. Move it nearer the origin or use a wider span.";
const squared = ({ x, y }: ExactVector) => x * x + y * y;
const exactDot = (a: ExactVector, b: ExactVector) => a.x * b.x + a.y * b.y;
const exactCross = (a: ExactVector, b: ExactVector) => a.x * b.y - a.y * b.x;
const radians = Math.PI / 180;

function checkedPoint(p: Point): Point {
  finite(p.x);
  finite(p.y);
  return p;
}

// Scale exact determinants or radial components together, keeping their signs,
// with no overflow even for widely separated finite coordinates.
function mantissa(value: bigint): readonly [number, number] {
  if (!value) return [0, 0];
  const magnitude = value < 0n ? -value : value;
  const bits = magnitude.toString(2).length;
  const count = Math.min(bits, 54);
  const head = Number(magnitude >> BigInt(bits - count)) * 2 ** (1 - count);
  return [value < 0n ? -head : head, bits - 1];
}

function scaledPair(x: bigint, y: bigint, squareRoots = false): Point {
  const [first, a] = mantissa(x);
  const [second, b] = mantissa(y);
  const exponent = x && y ? Math.max(a, b) : x ? a : b;
  const scaled = squareRoots
    ? (value: number, power: number) => Math.sqrt(value) * 2 ** ((power - exponent) / 2)
    : (value: number, power: number) => value * 2 ** (power - exponent);
  return { x: x ? scaled(first, a) : 0, y: y ? scaled(second, b) : 0 };
}

function unit(radial: ExactVector): Point {
  const stable = scaledPair(radial.x, radial.y);
  const length = Math.hypot(stable.x, stable.y);
  return { x: stable.x / length, y: stable.y / length };
}

function heading(radial: ExactVector): number {
  const { x, y } = scaledPair(radial.x, radial.y);
  return normalizeAngle(Math.atan2(y, x) / radians);
}

function relativeSweep(start: ExactVector, end: ExactVector, clockwise: boolean): number {
  const cross = exactCross(start, end);
  const dot = exactDot(start, end);
  if (!cross) {
    if (dot > 0n) throw new GeometryDomainError("Choose an end direction different from the start ray.");
    return clockwise ? -180 : 180;
  }
  const { x, y } = scaledPair(dot, clockwise ? -cross : cross);
  const principal = Math.atan2(y, x) / radians;
  const positive = principal < 0 ? 360 + principal : principal;
  if (!(positive > 0 && positive < 360)) throw new GeometryDomainError(precision);
  return clockwise ? -positive : positive;
}

function fromChord(radiusSquared: bigint, chord: number): number {
  if (!Number.isFinite(chord) || !chord) throw new GeometryDomainError("Enter a finite nonzero signed chord length.");
  const length = lattice(Math.abs(chord));
  const chordSquared = length * length;
  const remainder = 4n * radiusSquared - chordSquared;
  if (remainder < 0n) throw new GeometryDomainError("The chord is longer than the arc diameter. Enter a shorter chord.");
  if (!remainder) return 180;
  const { x, y } = scaledPair(remainder, chordSquared, true);
  const minor = 2 * Math.atan2(y, x) / radians;
  // A strictly fitting chord can round to 180° when the true deviation
  // from a semicircle is below angular precision. The native result still
  // needs to pass the same endpoint, chord and curvature checks.
  if (!(minor > 0 && minor <= 180)) throw new GeometryDomainError(precision);
  return chord > 0 ? minor : 360 - minor;
}

function rotate(vector: Point, degrees: number): Point {
  // Interpret negative small turns directly instead of rounding them across
  // the absolute-heading seam first.
  const { x, y } = angleComponents(Math.abs(degrees));
  const sin = degrees < 0 ? -y : y;
  return { x: vector.x * x - vector.y * sin, y: vector.y * x + vector.x * sin };
}

function pointOn(center: Point, radius: number, direction: Point): Point {
  return { x: finite(center.x + radius * direction.x), y: finite(center.y + radius * direction.y) };
}

function actualVector(a: Point, b: Point): Point {
  return { x: finite(a.x - b.x), y: finite(a.y - b.y) };
}

function sameRadiusPoint(a: Point, b: Point, tolerance: number): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
}

function constructNative(center: Point, radius: number, start: Point, end: Point, firstRay: ExactVector,
  lastAngle: number, signedSweep: number): ArcConstruction {
  const sweepAngle = Math.abs(signedSweep);
  if (!(sweepAngle > 0 && sweepAngle < 360)) throw new GeometryDomainError(precision);
  checkRadialExtent(center, radius);
  const startAngle = signedSweep > 0 ? heading(firstRay) : normalizeAngle(lastAngle);
  const arc = { kind: "arc" as const, center, radius, startAngle, sweepAngle };
  const first = arcPointAt(arc, signedSweep > 0 ? 0 : 1);
  const last = arcPointAt(arc, signedSweep > 0 ? 1 : 0);
  const middle = arcPointAt(arc, 0.5);

  const minor = Math.min(sweepAngle, 360 - sweepAngle);
  const chordLength = (2 * radius) * Math.sin(minor * radians / 2);
  // The chord orientation comes from the rotated initial radius, avoiding
  // subtraction of nearly equal world endpoint coordinates.
  const radialMid = rotate(unit(firstRay), signedSweep / 2);
  const direction = Math.sign(signedSweep);
  const along = { x: -direction * radialMid.y, y: direction * radialMid.x };
  const chord = actualVector(last, first);
  const tolerance = chordLength * localFidelity;
  if (!(chordLength > 0) || (!chord.x && !chord.y) ||
      !sameRadiusPoint(first, start, tolerance) || !sameRadiusPoint(last, end, tolerance) ||
      !sameRadiusPoint(chord, { x: along.x * chordLength, y: along.y * chordLength }, tolerance)) {
    throw new GeometryDomainError(precision);
  }

  // Compare the native midpoint against the native chord in its local normal.
  // Subtract both endpoints exactly before halving, and avoid 1 - cos for
  // tiny sweeps whose intended sagitta is much smaller than their chord.
  const a = exactDelta(middle, first);
  const b = exactDelta(middle, last);
  const midpointDelta = { x: roundLatticeRatio(a.x + b.x, 2n), y: roundLatticeRatio(a.y + b.y, 2n) };
  const sine = Math.sin(sweepAngle * radians / 4);
  const sagitta = ((2 * radius) * sine) * sine;
  const achieved = direction * (midpointDelta.x * along.y - midpointDelta.y * along.x);
  if (!(sagitta > 0) || !Number.isFinite(achieved) || Math.abs(achieved / sagitta - 1) > localFidelity) {
    throw new GeometryDomainError(precision);
  }
  return { arc, logicalStart: start, logicalEnd: end, signedSweep };
}

function fromThreePoints(start: Point, through: Point, end: Point): ArcConstruction {
  const support = circumcircleFacts(start, through, end);
  const { center, radius } = support.circle;
  const first = support.radial(start);
  const last = support.radial(end);
  const clockwise = orientation(start, through, end) < 0;
  const sweep = relativeSweep(first, last, clockwise);
  const result = constructNative(center, radius, start, end, first, heading(last), sweep);
  const progress = relativeSweep(clockwise ? last : first, support.radial(through), false);
  if (!(progress < result.arc.sweepAngle)) throw new GeometryDomainError(precision);
  const reconstructed = arcPointAt(result.arc, progress / result.arc.sweepAngle);
  if (squared(exactDelta(reconstructed, through)) > support.budget ** 2n) throw new GeometryDomainError(precision);
  return result;
}

export function arcConstruction(definition: ArcDefinition): ArcConstruction {
  const start = checkedPoint(definition.start);
  if (definition.kind === "3p") return fromThreePoints(start, checkedPoint(definition.through), checkedPoint(definition.end));
  const center = checkedPoint(definition.center);
  const initial = exactDelta(start, center);
  const radiusSquared = squared(initial);
  if (!radiusSquared) throw new GeometryDomainError("Choose a start point different from the arc center.");
  const signedSweep = definition.kind === "chord" ? fromChord(radiusSquared, definition.chord)
    : definition.kind === "angle" ? definition.angle : undefined;
  if (signedSweep !== undefined && (!Number.isFinite(signedSweep) || !signedSweep || Math.abs(signedSweep) >= 360)) {
    if (definition.kind === "chord") throw new GeometryDomainError(precision);
    throw new GeometryDomainError("Enter a finite nonzero included angle less than 360° in either direction.");
  }
  const radius = roundedLatticeLength(radiusSquared, 1n);
  if (!radius) throw new GeometryDomainError(precision);

  if (definition.kind === "center") {
    const end = exactDelta(checkedPoint(definition.endDirection), center);
    if (!squared(end)) throw new GeometryDomainError("Choose an end direction away from the center.");
    return constructNative(center, radius, start, pointOn(center, radius, unit(end)), initial, heading(end),
      relativeSweep(initial, end, definition.clockwise === true));
  }

  if (signedSweep === undefined) throw new Error("Missing arc sweep.");
  const endDirection = rotate(unit(initial), signedSweep);
  const end = pointOn(center, radius, endDirection);
  const endAngle = normalizeAngle(heading(initial) + signedSweep);
  const result = constructNative(center, radius, start, end, initial, endAngle, signedSweep);
  if (definition.kind === "chord") {
    const a = arcPointAt(result.arc, 0);
    const b = arcPointAt(result.arc, 1);
    const chord = lattice(Math.abs(definition.chord));
    const budget = chord >> 26n;
    const actual = squared(exactDelta(a, b));
    if (actual < (chord - budget) ** 2n || actual > (chord + budget) ** 2n) throw new GeometryDomainError(precision);
  }
  return result;
}
