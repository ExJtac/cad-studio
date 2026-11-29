import { encloseLatticeLength, exactDelta, finite, GeometryDomainError, lattice, lineFrame, roundLatticeRatio } from "./analytic.ts";
import { angleComponents } from "./angles.ts";
import type { ExactVector } from "./arc-construction.ts";
import type { Point } from "./cad.ts";
import { matchesAtCoordinatePrecision, projectFiniteEdge } from "./curve-projection.ts";
import { samePoint } from "./geometry.ts";
import { tangentLineFromSegment } from "./path-continuation.ts";
import { normalizePolylineWidth, polylineWidthInk, zeroPolylineWidth, type PolylineWidth } from "./polyline-width.ts";
import { polylineArcFromBulge, polylineSegmentTangent, type CurvedPolylineSegment, type Polyline, type PolylineSegment, type PolylineVertex } from "./polyline.ts";

export type DraftSegment =
  | { kind: "line" | "tangent"; end: Point }
  | { kind: "length"; length: number }
  | { kind: "3p"; through: Point; end: Point }
  | { kind: "angle"; angle: number; end: Point }
  | { kind: "direction"; directionPoint: Point; end: Point }
  | { kind: "radius"; radius: number; clockwise?: boolean; end: Point }
  | { kind: "center"; center: Point; endDirection: Point; clockwise?: boolean }
  | { kind: "center-angle"; center: Point; angle: number }
  | { kind: "center-chord"; center: Point; chord: number; clockwise?: boolean }
  | { kind: "radius-angle"; radius: number; angle: number; directionPoint: Point };
export type PolylinePendingPick = Readonly<{ kind: "through" | "direction" | "center"; point: Point }>;
export type PolylineClosure = "open" | "straight" | "tangent";

const unit = lattice(1);
const sublattice = 1n << 128n;
const accuracy = 1n << 26n; // Relative coordinate and curvature tolerance: sqrt(EPSILON).
const precision = "The polyline arc cannot be represented at this precision. Try closer coordinates or a different arc.";
const cross = (a: ExactVector, b: ExactVector) => a.x * b.y - a.y * b.x;
const dot = (a: ExactVector, b: ExactVector) => a.x * b.x + a.y * b.y;

type PositiveRatio = readonly [bigint, bigint];

// Bound the half-angle tangent without subtracting nearly equal radicals.
// Both the directed chord and centered ray constructions use these facts.
function halfAngleTangentBounds(q: bigint, m: bigint): readonly [PositiveRatio, PositiveRatio] {
  const [lo, hi] = encloseLatticeLength(q * q + m * m, 1n, sublattice);
  return q >= 0n
    ? [[m * sublattice, hi + q * sublattice], [m * sublattice, lo + q * sublattice]]
    : [[lo - q * sublattice, m * sublattice], [hi - q * sublattice, m * sublattice]];
}

function halfAngleBulge(q: bigint, c: bigint): number {
  const [a, b] = halfAngleTangentBounds(q, c < 0n ? -c : c).map(([n, d]) => roundLatticeRatio(n * unit, d));
  if (a !== b || !Number.isFinite(a) || a === 0) throw new GeometryDomainError(precision);
  return c < 0n ? -a : a;
}

export function polylineArcByTangent(start: Point, end: Point, tangent: ExactVector) {
  const chord = exactDelta(end, start);
  const c = cross(tangent, chord);
  if (!c) throw new GeometryDomainError("A tangent arc needs an endpoint off the tangent line.");
  const arc = polylineArcFromBulge(start, end, halfAngleBulge(dot(tangent, chord), c));
  const actual = polylineSegmentTangent(arc, 0);
  if (dot(tangent, actual) <= 0n || (cross(tangent, actual) ** 2n << 52n) > dot(tangent, tangent) * dot(actual, actual)) {
    throw new GeometryDomainError(precision);
  }
  return arc;
}

/** Signed three-point bulge from equally scaled arms directed out of the middle site. */
export function bulgeThroughArms(a: ExactVector, b: ExactVector): number {
  const c = cross(a, b);
  if (!c) return 0;
  return halfAngleBulge(-dot(a, b), -c);
}

export function polylineArcThroughPoints(start: Point, through: Point, end: Point) {
  const bulge = bulgeThroughArms(exactDelta(start, through), exactDelta(end, through));
  if (!bulge) throw new GeometryDomainError("A three-point arc needs three distinct, noncollinear points.");
  const arc = polylineArcFromBulge(start, end, bulge);
  const chord = exactDelta(end, start);
  const arm = exactDelta(through, start);
  const encoded = lattice(arc.bulge);
  const scale = 2n * unit * encoded;
  const signedArea = cross(chord, arm);
  // The implicit circle residual is measured against source altitude rather
  // than chord length, so rounding cannot erase a shallow through witness.
  const residual = scale * (dot(arm, arm) - dot(arm, chord)) -
    (unit * unit - encoded * encoded) * signedArea;
  if ((residual ** 2n << 54n) > ((unit * unit + encoded * encoded) * signedArea) ** 2n) {
    throw new GeometryDomainError(precision);
  }
  const [pick] = projectFiniteEdge(arc, through);
  if (!pick || pick.ambiguous || pick.parameter <= 0 || pick.parameter >= 1 ||
      !matchesAtCoordinatePrecision(pick, through)) throw new GeometryDomainError(precision);
  return arc;
}

function includedAngleBulge(angle: number, requireBranch = false) {
  if (!Number.isFinite(angle) || angle === 0 || Math.abs(angle) >= 360) {
    throw new GeometryDomainError("Enter a nonzero included angle strictly between −360° and 360°.");
  }
  const quarter = angleComponents(angle / 4);
  const bulge = quarter.y / quarter.x;
  const realized = Math.atan(bulge) * (720 / Math.PI);
  if (!bulge || (requireBranch && Math.sign(Math.abs(angle) - 180) !== Math.sign(Math.abs(bulge) - 1)) ||
      Math.abs(realized - angle) > Math.min(Math.abs(angle), 360 - Math.abs(angle)) * Math.sqrt(Number.EPSILON)) {
    throw new GeometryDomainError(precision);
  }
  return bulge;
}

export function polylineArcByAngle(start: Point, end: Point, angle: number) {
  return polylineArcFromBulge(start, end, includedAngleBulge(angle));
}

export function polylineArcByDirection(start: Point, directionPoint: Point, end: Point) {
  const tangent = exactDelta(authoredPoint(directionPoint), authoredPoint(start));
  if (tangent.x === 0n && tangent.y === 0n) {
    throw new GeometryDomainError("Choose a direction point distinct from the arc start.");
  }
  return polylineArcByTangent(start, authoredPoint(end), tangent);
}

export function polylineArcByRadius(start: Point, end: Point, radius: number, clockwise = false) {
  if (!Number.isFinite(radius) || radius === 0) throw new GeometryDomainError("Enter a finite nonzero signed polyline arc radius.");
  const chord = exactDelta(authoredPoint(end), authoredPoint(start));
  const chordSquared = dot(chord, chord);
  if (chordSquared === 0n) throw new GeometryDomainError("Choose distinct arc start and end points.");
  const requested = lattice(Math.abs(radius));
  const radicand = 4n * requested * requested - chordSquared;
  if (radicand < 0n) throw new GeometryDomainError("The endpoints are farther apart than the arc diameter. Use a larger radius.");
  const magnitude = radiusBulge(chordSquared, requested * requested, radicand, radius < 0);
  const arc = polylineArcFromBulge(start, end, clockwise ? -magnitude : magnitude);
  requireArcRadius(arc, chordSquared, requested * requested);
  return arc;
}

function radiusBulge(chordSquared: bigint, radiusSquared: bigint, radicand: bigint, major: boolean): number {
  if (radicand === 0n) return 1;
  const [chordLow, chordHigh] = encloseLatticeLength(chordSquared, 1n, sublattice);
  const [offsetLow, offsetHigh] = encloseLatticeLength(radicand, 1n, sublattice);
  const [diameterLow, diameterHigh] = encloseLatticeLength(4n * radiusSquared, 1n, sublattice);
  const low = major ? roundLatticeRatio(unit * (diameterLow + offsetLow), chordHigh)
    : roundLatticeRatio(unit * chordLow, diameterHigh + offsetHigh);
  const high = major ? roundLatticeRatio(unit * (diameterHigh + offsetHigh), chordLow)
    : roundLatticeRatio(unit * chordHigh, diameterLow + offsetLow);
  return checkedBranch(low, high, major);
}

function checkedBranch(low: number, high: number, major: boolean): number {
  if (low !== high || !Number.isFinite(low) || (major ? low <= 1 : low <= 0 || low >= 1)) {
    throw new GeometryDomainError(precision);
  }
  return low;
}

function preservesLength(actualSquared: bigint, requestedSquared: bigint) {
  const scaled = actualSquared * accuracy ** 2n;
  return scaled >= requestedSquared * (accuracy - 1n) ** 2n &&
    scaled <= requestedSquared * (accuracy + 1n) ** 2n;
}

function requireArcRadius(arc: CurvedPolylineSegment, chordSquared: bigint, radiusSquared: bigint) {
  const bulge = lattice(Math.abs(arc.bulge));
  const actualSquared = chordSquared * (unit * unit + bulge * bulge) ** 2n;
  const denominator = 4n * unit * bulge;
  if (!preservesLength(actualSquared, radiusSquared * denominator ** 2n) ||
      !preservesLength(lattice(arc.arc.radius) ** 2n, radiusSquared)) {
    throw new GeometryDomainError(precision);
  }
}

type Bounds = readonly [bigint, bigint];
const ordered = (a: bigint, b: bigint): Bounds => a <= b ? [a, b] : [b, a];
const perp = (v: ExactVector): ExactVector => ({ x: -v.y, y: v.x });

function centerRadius(start: Point, center: Point): ExactVector {
  const radial = exactDelta(authoredPoint(start), authoredPoint(center));
  if (dot(radial, radial) === 0n) throw new GeometryDomainError("Choose a center distinct from the arc start.");
  return radial;
}

// The complete coordinate is rounded only after the signed displacement has
// been combined with the world base. Certify the rounding error against the
// resulting chord, since a radius-based budget can hide a shallow endpoint.
function realizeArcEndpoint(start: Point, axes: Readonly<{ x: Bounds; y: Bounds }>, denominator: bigint): Point {
  const coordinate = ([lower, upper]: Bounds) => {
    const a = roundLatticeRatio(lower, denominator);
    const b = roundLatticeRatio(upper, denominator);
    if (a !== b) throw new GeometryDomainError(precision);
    return a;
  };
  const end = { x: coordinate(axes.x), y: coordinate(axes.y) };
  const chord = exactDelta(end, start);
  const differenceSquared = (axis: keyof Point) => {
    const encoded = lattice(end[axis]) * denominator;
    const [a, b] = axes[axis].map(value => (encoded - value) ** 2n);
    return a > b ? a : b;
  };
  if (dot(chord, chord) === 0n ||
      (differenceSquared("x") + differenceSquared("y")) * accuracy ** 2n >
      dot(chord, chord) * denominator ** 2n) {
    throw new GeometryDomainError(precision);
  }
  return end;
}

function projectArcEndpoint(
  start: Point, base: Point, direction: ExactVector, factorNumeratorSquared: bigint, factorDenominatorSquared: bigint,
): Point {
  const axisBounds = (axis: keyof Point): Bounds => {
    const [lo, hi] = encloseLatticeLength(direction[axis] ** 2n * factorNumeratorSquared, factorDenominatorSquared, sublattice);
    const origin = lattice(base[axis]) * sublattice;
    return direction[axis] < 0n ? [origin - hi, origin - lo] : [origin + lo, origin + hi];
  };
  return realizeArcEndpoint(start, { x: axisBounds("x"), y: axisBounds("y") }, sublattice);
}

function verifyCenteredArc(start: Point, end: Point, center: Point, radiusSquared: bigint, bulge: number) {
  const arc = polylineArcFromBulge(start, end, bulge);
  const chord = exactDelta(end, start);
  requireArcRadius(arc, dot(chord, chord), radiusSquared);

  const encoded = lattice(arc.bulge);
  const scale = 4n * unit * encoded;
  const skew = unit * unit - encoded * encoded;
  const towardCenter = exactDelta(center, start);
  // The encoded center is the chord midpoint plus the perpendicular
  // bisector offset (1 − b²)/(4b) times the chord length.
  const normal = perp(chord);
  const residual = {
    x: scale * towardCenter.x - scale * chord.x / 2n - skew * normal.x,
    y: scale * towardCenter.y - scale * chord.y / 2n - skew * normal.y,
  };
  const consumer = exactDelta(arc.arc.center, center);
  if (dot(residual, residual) * accuracy ** 2n > radiusSquared * scale ** 2n ||
      dot(consumer, consumer) * accuracy ** 2n > radiusSquared) throw new GeometryDomainError(precision);
  return arc;
}

function rayBulge(radial: ExactVector, direction: ExactVector, clockwise: boolean) {
  const q = dot(radial, direction);
  const turn = cross(radial, direction) * (clockwise ? -1n : 1n);
  if (turn === 0n) {
    if (q > 0n) throw new GeometryDomainError("Choose an end direction different from the start ray.");
    return clockwise ? -1 : 1;
  }
  const major = turn < 0n;
  const [lowTangent, highTangent] = halfAngleTangentBounds(q, major ? -turn : turn);
  const quarter = ([n, d]: PositiveRatio, lower: boolean) => {
    const root = encloseLatticeLength(n * n + d * d, 1n, sublattice)[major === lower ? 0 : 1];
    const divisor = root + d * sublattice;
    return major ? roundLatticeRatio(unit * divisor, n * sublattice) : roundLatticeRatio(unit * n * sublattice, divisor);
  };
  const low = quarter(major ? highTangent : lowTangent, true);
  const high = quarter(major ? lowTangent : highTangent, false);
  return (clockwise ? -1 : 1) * checkedBranch(low, high, major);
}

export function polylineArcByCenterRay(start: Point, center: Point, endDirection: Point, clockwise = false) {
  const radial = centerRadius(start, center);
  const ray = exactDelta(authoredPoint(endDirection), center);
  const raySquared = dot(ray, ray);
  if (raySquared === 0n) throw new GeometryDomainError("Choose an end direction point distinct from the center.");
  const radiusSquared = dot(radial, radial);
  const bulge = rayBulge(radial, ray, clockwise);
  const end = projectArcEndpoint(start, center, ray, radiusSquared, raySquared);
  return verifyCenteredArc(start, end, center, radiusSquared, bulge);
}

export function polylineArcByCenterAngle(start: Point, center: Point, angle: number) {
  const radial = centerRadius(start, center);
  const bulge = includedAngleBulge(angle, true);
  const reduced = Math.abs(angle) > 180 ? angle - Math.sign(angle) * 360 : angle;
  const components = angleComponents(reduced);
  const sin = lattice(components.y);
  const cos = lattice(components.x);
  const shallow = Math.abs(reduced) < 45;
  // For a shallow rotation cos can round to 1 while sin still carries the
  // displacement. Keep cos−1 via the equivalent −sin²/(1+cos).
  const denominator = shallow ? unit * (unit + cos) : unit;
  const sine = shallow ? sin * (unit + cos) : sin;
  const cosMinusOne = shallow ? -sin * sin : cos - unit;
  const normal = perp(radial);
  const axisBounds = (axis: keyof Point): Bounds => {
    const value = lattice(start[axis]) * denominator + radial[axis] * cosMinusOne + normal[axis] * sine;
    return [value, value];
  };
  const end = realizeArcEndpoint(start, { x: axisBounds("x"), y: axisBounds("y") }, denominator);
  return verifyCenteredArc(start, end, center, dot(radial, radial), bulge);
}

export function polylineArcByCenterChord(start: Point, center: Point, chord: number, clockwise = false) {
  const radial = centerRadius(start, center);
  if (!Number.isFinite(chord) || chord === 0) throw new GeometryDomainError("Enter a finite nonzero signed arc chord length.");
  const radiusSquared = dot(radial, radial);
  const length = lattice(Math.abs(chord));
  const chordSquared = length * length;
  const radicand = 4n * radiusSquared - chordSquared;
  if (radicand < 0n) throw new GeometryDomainError("The chord is longer than the arc diameter. Enter a shorter chord.");
  const major = chord < 0;
  const clockwiseSign = clockwise ? -1n : 1n;
  const sineSign = major ? -clockwiseSign : clockwiseSign;
  const denominator = 2n * radiusSquared * sublattice;
  const normal = perp(radial);
  const [lo, hi] = encloseLatticeLength(radicand, 1n, sublattice);
  const axisBounds = (axis: keyof Point) => {
    const base = lattice(start[axis]) * denominator - radial[axis] * chordSquared * sublattice;
    const sine = sineSign * normal[axis] * length;
    return ordered(base + lo * sine, base + hi * sine);
  };
  const end = realizeArcEndpoint(start, { x: axisBounds("x"), y: axisBounds("y") }, denominator);
  const actual = exactDelta(end, start);
  if (!preservesLength(dot(actual, actual), chordSquared)) throw new GeometryDomainError(precision);
  const bulge = Number(clockwiseSign) * radiusBulge(chordSquared, radiusSquared, radicand, major);
  return verifyCenteredArc(start, end, center, radiusSquared, bulge);
}

export function polylineArcByRadiusAngle(start: Point, radius: number, angle: number, directionPoint: Point) {
  if (!Number.isFinite(radius) || radius <= 0) throw new GeometryDomainError("Enter a finite positive radius for Radius/Angle Arc.");
  const bulge = includedAngleBulge(angle, true);
  const direction = exactDelta(authoredPoint(directionPoint), authoredPoint(start));
  const directionSquared = dot(direction, direction);
  if (directionSquared === 0n) throw new GeometryDomainError("Choose a chord direction point distinct from the arc start.");

  const radiusUnits = lattice(radius);
  const minor = Math.min(Math.abs(angle), 360 - Math.abs(angle));
  const chordNumerator = 2n * radiusUnits * lattice(angleComponents(minor / 2).y);
  const componentDenominatorSquared = directionSquared * unit * unit;
  const end = projectArcEndpoint(start, start, direction, chordNumerator ** 2n, componentDenominatorSquared);
  const actual = exactDelta(end, start);
  for (const axis of ["x", "y"] as const) {
    // An orthogonal component cannot hide the loss of a real component
    // of the authored chord direction at a translated endpoint.
    if (direction[axis] * actual[axis] < 0n ||
        !preservesLength(actual[axis] ** 2n * componentDenominatorSquared, (direction[axis] * chordNumerator) ** 2n)) {
      throw new GeometryDomainError(precision);
    }
  }
  const chordSquared = dot(actual, actual);
  if (dot(direction, actual) <= 0n || cross(direction, actual) ** 2n * accuracy ** 2n > directionSquared * chordSquared) {
    throw new GeometryDomainError(precision);
  }
  const arc = polylineArcFromBulge(start, end, bulge);
  requireArcRadius(arc, chordSquared, radiusUnits ** 2n);
  return arc;
}

function authoredPoint(point: Point): Point {
  return Object.freeze({ x: finite(point.x), y: finite(point.y) });
}

export class PolylineDraft {
  #vertices: PolylineVertex[];
  #pending?: PolylinePendingPick;
  #width: PolylineWidth = zeroPolylineWidth;

  constructor(start: Point) {
    this.#vertices = [Object.freeze({ point: authoredPoint(start), bulge: 0 })];
  }

  get vertices(): readonly PolylineVertex[] { return this.#vertices.slice(); }
  get start(): Point { return this.#vertices[0].point; }
  get endpoint(): Point { return this.#vertices.at(-1)!.point; }
  get pendingPick(): PolylinePendingPick | undefined { return this.#pending; }
  get inputReference(): Point { return this.#pending?.point ?? this.endpoint; }
  get width(): PolylineWidth { return this.#width; }
  get hasSegment(): boolean { return this.#vertices.length > 1; }

  pickPending(kind: PolylinePendingPick["kind"], point: Point) {
    if (samePoint(this.endpoint, point)) throw new GeometryDomainError(`Choose a ${kind} point distinct from the arc start.`);
    this.#pending = Object.freeze({ kind, point: authoredPoint(point) });
  }

  clearIncomplete() { this.#pending = undefined; }

  setWidth(start: number, end: number) {
    this.#width = normalizePolylineWidth(start, end) ?? zeroPolylineWidth;
  }

  undo() {
    this.clearIncomplete();
    if (!this.hasSegment) return;
    this.#width = this.#vertices.at(-2)!.width ?? zeroPolylineWidth;
    this.#vertices.pop();
    this.#vertices[this.#vertices.length - 1] = Object.freeze({ point: this.endpoint, bulge: 0 });
  }

  #terminalEdge(): PolylineSegment {
    const previous = this.#vertices.at(-2);
    if (!previous) throw new GeometryDomainError("Add a segment first to establish a tangent direction.");
    const start = previous.point;
    const end = this.endpoint;
    return previous.bulge
      ? polylineArcFromBulge(start, end, previous.bulge)
      : { kind: "line" as const, start, end };
  }

  #segment(input: DraftSegment): PolylineSegment {
    const start = this.endpoint;
    if (input.kind === "length") return tangentLineFromSegment(this.#terminalEdge(), input.length);
    if (input.kind === "center") return polylineArcByCenterRay(start, input.center, input.endDirection, input.clockwise);
    if (input.kind === "center-angle") return polylineArcByCenterAngle(start, input.center, input.angle);
    if (input.kind === "center-chord") return polylineArcByCenterChord(start, input.center, input.chord, input.clockwise);
    if (input.kind === "radius-angle") return polylineArcByRadiusAngle(start, input.radius, input.angle, input.directionPoint);
    const end = authoredPoint(input.end);
    if (input.kind === "tangent") return polylineArcByTangent(start, end, polylineSegmentTangent(this.#terminalEdge(), 1));
    if (input.kind === "3p") return polylineArcThroughPoints(start, input.through, end);
    if (input.kind === "angle") return polylineArcByAngle(start, end, input.angle);
    if (input.kind === "direction") return polylineArcByDirection(start, input.directionPoint, end);
    if (input.kind === "radius") return polylineArcByRadius(start, end, input.radius, input.clockwise);
    lineFrame({ start, end });
    return { kind: "line", start, end };
  }

  #segmentVertices(segment: PolylineSegment, widths: PolylineWidth): readonly [PolylineVertex, PolylineVertex] {
    const width = normalizePolylineWidth(widths.start, widths.end);
    return [
      Object.freeze({ point: segment.start, bulge: segment.kind === "arc" ? segment.bulge : 0, ...(width ? { width } : {}) }),
      Object.freeze({ point: authoredPoint(segment.end), bulge: 0 }),
    ];
  }

  append(input: DraftSegment, width: PolylineWidth = this.#width) {
    const next = this.#segmentVertices(this.#segment(input), width);
    const prior = this.#vertices.at(-2);
    // Only the new strip and its join with the previous segment can change.
    polylineWidthInk({ kind: "polyline", vertices: prior ? [prior, ...next] : next, closed: false });
    this.#vertices.splice(-1, 1, ...next);
    this.setWidth(width.end, width.end);
    this.clearIncomplete();
  }

  preview(input?: DraftSegment, width: PolylineWidth = this.#width): Polyline {
    const vertices = input ? [...this.#vertices.slice(0, -1), ...this.#segmentVertices(this.#segment(input), width)] : this.vertices;
    const path: Polyline = Object.freeze({ kind: "polyline", vertices: Object.freeze(vertices), closed: false });
    if (input) polylineWidthInk(path);
    return path;
  }

  finish(closure: PolylineClosure = "open", widths: PolylineWidth = this.#width): Polyline {
    if (!this.hasSegment) throw new GeometryDomainError("Add at least one polyline segment before finishing.");
    const vertices = this.#vertices.slice();
    if (closure === "open") return { kind: "polyline", vertices, closed: false };
    const first = vertices[0].point;
    if (samePoint(this.endpoint, first)) vertices.pop();
    else if (closure === "tangent") {
      vertices[vertices.length - 1] = this.#segmentVertices(this.#segment({ kind: "tangent", end: first }), widths)[0];
    } else {
      lineFrame({ start: this.endpoint, end: first });
      const width = normalizePolylineWidth(widths.start, widths.end);
      vertices[vertices.length - 1] = Object.freeze({ point: this.endpoint, bulge: 0, ...(width ? { width } : {}) });
    }
    if (vertices.length < 2 || (vertices.length === 2 && vertices.every(vertex => vertex.bulge === 0))) {
      throw new GeometryDomainError("Close needs three vertices, or two vertices with a curved segment.");
    }
    const path: Polyline = { kind: "polyline", vertices, closed: true };
    polylineWidthInk(path);
    return path;
  }
}
