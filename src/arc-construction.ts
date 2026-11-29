import { checkRadialExtent, encloseLatticeLength, exactDelta, finite, GeometryDomainError, lattice, orientation, roundedLatticeLength, roundLatticeRatio } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import { circumcircleFacts } from "./circle.ts";
import { arcPointAt, type Arc } from "./geometry.ts";

export type ArcDefinition =
  | Readonly<{ kind: "3p"; start: Point; through: Point; end: Point }>
  | Readonly<{ kind: "center"; center: Point; start: Point; endDirection: Point; clockwise?: boolean }>
  | Readonly<{ kind: "angle"; center: Point; start: Point; angle: number }>
  | Readonly<{ kind: "chord"; center: Point; start: Point; chord: number }>
  | Readonly<{ kind: "radius"; start: Point; end: Point; radius: number; clockwise?: boolean }>
  | Readonly<{ kind: "end-angle"; start: Point; end: Point; angle: number }>
  | Readonly<{ kind: "tangent"; start: Point; end: Point; direction: number }>;

type EndpointDefinition = Extract<ArcDefinition, { kind: "radius" | "end-angle" | "tangent" }>;
export type ExactVector = Readonly<{ x: bigint; y: bigint }>;
type RationalCenter = Readonly<{ numerator: ExactVector; denominator: bigint }>;
export type ArcConstruction = Readonly<{
  arc: Arc; logicalStart: Point; logicalEnd: Point; signedSweep: number; initialTangent?: Point;
}>;
const localFidelity = Math.sqrt(Number.EPSILON);
const precision = "The native arc cannot preserve this sweep and curvature at available coordinate precision. Move it nearer the origin or use a wider span.";
const squared = ({ x, y }: ExactVector) => x * x + y * y;
const exactDot = (a: ExactVector, b: ExactVector) => a.x * b.x + a.y * b.y;
const exactCross = (a: ExactVector, b: ExactVector) => a.x * b.y - a.y * b.x;
const radians = Math.PI / 180;
const latticeUnit = lattice(1);
const circleCenterScale = 1n << 128n; // Sub-lattice enclosure for a bisector square root.
const exactPoint = (point: Point): ExactVector => ({ x: lattice(point.x), y: lattice(point.y) });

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

export function unitDirection(radial: ExactVector): Point {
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
  const { x, y } = angleComponents(degrees);
  return { x: vector.x * x - vector.y * y, y: vector.y * x + vector.x * y };
}

function pointOn(center: Point, radius: number, direction: Point): Point {
  return { x: finite(center.x + radius * direction.x), y: finite(center.y + radius * direction.y) };
}

function actualVector(a: Point, b: Point): Point {
  return { x: finite(a.x - b.x), y: finite(a.y - b.y) };
}

function withinPointTolerance(a: Point, b: Point, tolerance: number): boolean {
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
  const radialMid = rotate(unitDirection(firstRay), signedSweep / 2);
  const direction = Math.sign(signedSweep);
  const along = { x: -direction * radialMid.y, y: direction * radialMid.x };
  const chord = actualVector(last, first);
  const tolerance = chordLength * localFidelity;
  if (!(chordLength > 0) || (!chord.x && !chord.y) ||
      !withinPointTolerance(first, start, tolerance) || !withinPointTolerance(last, end, tolerance) ||
      !withinPointTolerance(chord, { x: along.x * chordLength, y: along.y * chordLength }, tolerance)) {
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

function requireIncludedAngle(angle: number): number {
  if (!Number.isFinite(angle) || !angle || Math.abs(angle) >= 360) {
    throw new GeometryDomainError("Enter a finite nonzero included angle less than 360° in either direction.");
  }
  return angle;
}

function radialTo(point: ExactVector, center: RationalCenter): ExactVector {
  const sign = center.denominator < 0n ? -1n : 1n;
  return {
    x: sign * (point.x * center.denominator - center.numerator.x),
    y: sign * (point.y * center.denominator - center.numerator.y),
  };
}

function endpointsNative(start: Point, end: Point, idealCenter: RationalCenter, radius: number, signedSweep?: number) {
  if (!radius) throw new GeometryDomainError(precision);
  const center = {
    x: roundLatticeRatio(idealCenter.numerator.x, idealCenter.denominator),
    y: roundLatticeRatio(idealCenter.numerator.y, idealCenter.denominator),
  };
  const first = radialTo(exactPoint(start), idealCenter);
  const last = radialTo(exactPoint(end), idealCenter);
  const sweep = signedSweep ?? relativeSweep(first, last, idealCenter.denominator < 0n);
  return constructNative(center, radius, start, end, first, heading(last), sweep);
}

function radiusCenter(sum: ExactVector, chord: ExactVector, chordSquared: bigint, remainder: bigint, side: bigint): RationalCenter {
  const scale = circleCenterScale;
  const component = (mid: bigint, normal: bigint) => {
    // Compute each scaled component's radical directly so the enclosure
    // cannot grow when multiplied by a long chord. Round after adding the
    // exact midpoint term, which can cancel most of the offset.
    const [lower, upper] = encloseLatticeLength(normal * normal * remainder, chordSquared, scale);
    const direction = normal < 0n ? -side : side;
    const base = mid * scale;
    const low = roundLatticeRatio(base + direction * lower, 2n * scale);
    const high = roundLatticeRatio(base + direction * upper, 2n * scale);
    if (low !== high) throw new GeometryDomainError(precision);
    // Keep an ideal sub-lattice representative for heading construction.
    return 2n * base + direction * (lower + upper);
  };
  return { numerator: { x: component(sum.x, -chord.y), y: component(sum.y, chord.x) }, denominator: 4n * scale };
}

export function nativeArcTangent(arc: Arc, parameter: 0 | 1, clockwise: boolean): Point {
  const radial = angleComponents(arc.startAngle + parameter * arc.sweepAngle);
  return clockwise ? { x: radial.y, y: -radial.x } : { x: -radial.y, y: radial.x };
}

export function tangentArcFromVector(start: Point, end: Point, tangent: ExactVector): ArcConstruction {
  checkedPoint(start);
  checkedPoint(end);
  const chord = exactDelta(end, start);
  const chordSquared = squared(chord);
  if (!chordSquared) throw new GeometryDomainError("Choose distinct arc start and end points.");
  if (!squared(tangent)) throw new GeometryDomainError(precision);
  const denominator = 2n * exactCross(tangent, chord);
  if (!denominator) throw new GeometryDomainError("The start tangent is parallel to the chord. No finite arc fits these endpoints.");
  const first = exactPoint(start);
  const idealCenter = {
    numerator: { x: first.x * denominator - tangent.y * chordSquared, y: first.y * denominator + tangent.x * chordSquared },
    denominator,
  };
  const radius = roundedLatticeLength(chordSquared * chordSquared * squared(tangent), denominator * denominator);
  const result = endpointsNative(start, end, idealCenter, radius);
  const clockwise = result.signedSweep < 0;
  const actualTangent = nativeArcTangent(result.arc, clockwise ? 1 : 0, clockwise);
  if (!withinPointTolerance(actualTangent, unitDirection(tangent), localFidelity)) throw new GeometryDomainError(precision);
  return { ...result, initialTangent: actualTangent };
}

function fromEndpoints(definition: EndpointDefinition, start: Point): ArcConstruction {
  if (definition.kind === "tangent") {
    const direction = finite(definition.direction);
    const basis = angleComponents(direction);
    if (direction % 90 !== 0 && (!basis.x || !basis.y)) throw new GeometryDomainError(precision);
    return tangentArcFromVector(start, definition.end, exactPoint(basis));
  }

  const end = checkedPoint(definition.end);
  const chord = exactDelta(end, start);
  const chordSquared = squared(chord);
  if (!chordSquared) throw new GeometryDomainError("Choose distinct arc start and end points.");
  const first = exactPoint(start);


  const last = exactPoint(end);
  const sum = { x: first.x + last.x, y: first.y + last.y };
  if (definition.kind === "radius") {
    if (!Number.isFinite(definition.radius) || !definition.radius) throw new GeometryDomainError("Enter a finite nonzero signed arc radius.");
    const radius = Math.abs(definition.radius);
    const twice = 2n * lattice(radius);
    const remainder = twice * twice - chordSquared;
    if (remainder < 0n) throw new GeometryDomainError("The endpoints are farther apart than the arc diameter. Use a larger radius.");
    const major = definition.radius < 0;
    const direction = definition.clockwise ? -1 : 1;
    const sides = scaledPair(remainder, chordSquared, true);
    const minor = remainder ? 2 * Math.atan2(sides.y, sides.x) / radians : 180;
    const sweep = direction * (major ? 360 - minor : minor);
    const idealCenter = radiusCenter(sum, chord, chordSquared, remainder, BigInt(major ? -direction : direction));
    return endpointsNative(start, end, idealCenter, radius, sweep);
  }

  const angle = requireIncludedAngle(definition.angle);
  const span = Math.abs(angle);
  const half = angleComponents(Math.min(span, 360 - span) / 2);
  const sine = lattice(half.y);
  if (!sine) throw new GeometryDomainError(precision);
  const cotNumerator = lattice(half.x) * BigInt(Math.sign(angle) * (span > 180 ? -1 : 1));
  const denominator = 2n * sine;
  const idealCenter = {
    numerator: { x: sum.x * sine - chord.y * cotNumerator, y: sum.y * sine + chord.x * cotNumerator },
    denominator,
  };
  const radius = roundedLatticeLength(chordSquared * latticeUnit * latticeUnit, denominator * denominator);
  return endpointsNative(start, end, idealCenter, radius, angle);
}

export function arcConstruction(definition: ArcDefinition): ArcConstruction {
  const start = checkedPoint(definition.start);
  if (definition.kind === "radius" || definition.kind === "end-angle" || definition.kind === "tangent") return fromEndpoints(definition, start);
  if (definition.kind === "3p") return fromThreePoints(start, checkedPoint(definition.through), checkedPoint(definition.end));
  const center = checkedPoint(definition.center);
  const initial = exactDelta(start, center);
  const radiusSquared = squared(initial);
  if (!radiusSquared) throw new GeometryDomainError("Choose a start point different from the arc center.");
  const signedSweep = definition.kind === "chord" ? fromChord(radiusSquared, definition.chord)
    : definition.kind === "angle" ? requireIncludedAngle(definition.angle) : undefined;
  const radius = roundedLatticeLength(radiusSquared, 1n);
  if (!radius) throw new GeometryDomainError(precision);

  if (definition.kind === "center") {
    const end = exactDelta(checkedPoint(definition.endDirection), center);
    if (!squared(end)) throw new GeometryDomainError("Choose an end direction away from the center.");
    return constructNative(center, radius, start, pointOn(center, radius, unitDirection(end)), initial, heading(end),
      relativeSweep(initial, end, definition.clockwise === true));
  }

  if (signedSweep === undefined) throw new Error("Missing arc sweep.");
  const endDirection = rotate(unitDirection(initial), signedSweep);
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
