import { encloseLatticeLength, exactDelta, finite, GeometryDomainError, lattice, lineFrame, roundLatticeRatio } from "./analytic.ts";
import { angleComponents } from "./angles.ts";
import type { ExactVector } from "./arc-construction.ts";
import type { Point } from "./cad.ts";
import { matchesAtCoordinatePrecision, projectFiniteEdge } from "./curve-projection.ts";
import { samePoint } from "./geometry.ts";
import { tangentLineFromSegment } from "./path-continuation.ts";
import { polylineArcFromBulge, polylineSegmentTangent, type Polyline, type PolylineSegment, type PolylineVertex } from "./polyline.ts";

export type DraftSegment =
  | { kind: "line" | "tangent"; end: Point }
  | { kind: "length"; length: number }
  | { kind: "3p"; through: Point; end: Point }
  | { kind: "angle"; angle: number; end: Point }
  | { kind: "direction"; directionPoint: Point; end: Point }
  | { kind: "radius"; radius: number; clockwise?: boolean; end: Point };
export type PolylinePendingPick = Readonly<{ kind: "through" | "direction"; point: Point }>;
export type PolylineClosure = "open" | "straight" | "tangent";

const unit = lattice(1);
const sublattice = 1n << 128n;
const precision = "The polyline arc cannot be represented at this precision. Try closer coordinates or a different arc.";
const cross = (a: ExactVector, b: ExactVector) => a.x * b.y - a.y * b.x;
const dot = (a: ExactVector, b: ExactVector) => a.x * b.x + a.y * b.y;

function halfAngleBulge(q: bigint, c: bigint): number {
  const m = c < 0n ? -c : c;
  const bounds = encloseLatticeLength(q * q + m * m, 1n, sublattice);
  const [a, b] = bounds.map(root => q >= 0n
    ? roundLatticeRatio(m * sublattice * unit, root + q * sublattice)
    : roundLatticeRatio((root - q * sublattice) * unit, m * sublattice));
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

export function polylineArcThroughPoints(start: Point, through: Point, end: Point) {
  const a = exactDelta(start, through);
  const b = exactDelta(end, through);
  const c = cross(a, b);
  if (!c) throw new GeometryDomainError("A three-point arc needs three distinct, noncollinear points.");
  const arc = polylineArcFromBulge(start, end, halfAngleBulge(-dot(a, b), -c));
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

export function polylineArcByAngle(start: Point, end: Point, angle: number) {
  if (!Number.isFinite(angle) || angle === 0 || Math.abs(angle) >= 360) {
    throw new GeometryDomainError("Enter a nonzero included angle strictly between −360° and 360°.");
  }
  const quarter = angleComponents(angle / 4);
  const bulge = quarter.y / quarter.x;
  const realized = Math.atan(bulge) * (720 / Math.PI);
  if (!bulge || Math.abs(realized - angle) > Math.min(Math.abs(angle), 360 - Math.abs(angle)) * Math.sqrt(Number.EPSILON)) {
    throw new GeometryDomainError(precision);
  }
  return polylineArcFromBulge(start, end, bulge);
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
  const major = radius < 0;
  let magnitude = 1;
  if (radicand > 0n) {
    const [chordLow, chordHigh] = encloseLatticeLength(chordSquared, 1n, sublattice);
    const [offsetLow, offsetHigh] = encloseLatticeLength(radicand, 1n, sublattice);
    const diameter = 2n * requested * sublattice;
    // The two roots appear monotonically in opposite sides of this ratio.
    // Reverse their positions for the reciprocal (major) branch.
    const low = major ? roundLatticeRatio(unit * (diameter + offsetLow), chordHigh)
      : roundLatticeRatio(unit * chordLow, diameter + offsetHigh);
    const high = major ? roundLatticeRatio(unit * (diameter + offsetHigh), chordLow)
      : roundLatticeRatio(unit * chordHigh, diameter + offsetLow);
    if (low !== high || !Number.isFinite(low) || (major ? low <= 1 : low <= 0 || low >= 1)) {
      throw new GeometryDomainError(precision);
    }
    magnitude = low;
  }
  const arc = polylineArcFromBulge(start, end, clockwise ? -magnitude : magnitude);
  const bulge = lattice(Math.abs(arc.bulge));
  const accuracy = 1n << 26n;
  const actualSquared = chordSquared * ((unit * unit + bulge * bulge) * accuracy) ** 2n;
  const denominator = 4n * unit * bulge;
  if (actualSquared < (requested * denominator * (accuracy - 1n)) ** 2n ||
      actualSquared > (requested * denominator * (accuracy + 1n)) ** 2n ||
      Math.abs(arc.arc.radius / Math.abs(radius) - 1) > Math.sqrt(Number.EPSILON)) {
    throw new GeometryDomainError(precision);
  }
  return arc;
}

function authoredPoint(point: Point): Point {
  return Object.freeze({ x: finite(point.x), y: finite(point.y) });
}

export class PolylineDraft {
  #vertices: PolylineVertex[];
  #pending?: PolylinePendingPick;

  constructor(start: Point) {
    this.#vertices = [Object.freeze({ point: authoredPoint(start), bulge: 0 })];
  }

  get vertices(): readonly PolylineVertex[] { return this.#vertices.slice(); }
  get start(): Point { return this.#vertices[0].point; }
  get endpoint(): Point { return this.#vertices.at(-1)!.point; }
  get pendingPick(): PolylinePendingPick | undefined { return this.#pending; }
  get inputReference(): Point { return this.#pending?.point ?? this.endpoint; }
  get hasSegment(): boolean { return this.#vertices.length > 1; }

  pickPending(kind: PolylinePendingPick["kind"], point: Point) {
    if (samePoint(this.endpoint, point)) throw new GeometryDomainError(`Choose a ${kind} point distinct from the arc start.`);
    this.#pending = Object.freeze({ kind, point: authoredPoint(point) });
  }

  clearIncomplete() { this.#pending = undefined; }

  undo() {
    this.clearIncomplete();
    if (!this.hasSegment) return;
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
    const end = authoredPoint(input.end);
    if (input.kind === "tangent") return polylineArcByTangent(start, end, polylineSegmentTangent(this.#terminalEdge(), 1));
    if (input.kind === "3p") return polylineArcThroughPoints(start, input.through, end);
    if (input.kind === "angle") return polylineArcByAngle(start, end, input.angle);
    if (input.kind === "direction") return polylineArcByDirection(start, input.directionPoint, end);
    if (input.kind === "radius") return polylineArcByRadius(start, end, input.radius, input.clockwise);
    lineFrame({ start, end });
    return { kind: "line", start, end };
  }

  #segmentVertices(segment: PolylineSegment): readonly [PolylineVertex, PolylineVertex] {
    return [
      Object.freeze({ point: segment.start, bulge: segment.kind === "arc" ? segment.bulge : 0 }),
      Object.freeze({ point: authoredPoint(segment.end), bulge: 0 }),
    ];
  }

  append(input: DraftSegment) {
    const next = this.#segmentVertices(this.#segment(input));
    this.#vertices.splice(-1, 1, ...next);
    this.clearIncomplete();
  }

  preview(input?: DraftSegment): Polyline {
    const vertices = input ? [...this.#vertices.slice(0, -1), ...this.#segmentVertices(this.#segment(input))] : this.vertices;
    return { kind: "polyline", vertices, closed: false };
  }

  finish(closure: PolylineClosure = "open"): Polyline {
    if (!this.hasSegment) throw new GeometryDomainError("Add at least one polyline segment before finishing.");
    const vertices = this.#vertices.slice();
    if (closure === "open") return { kind: "polyline", vertices, closed: false };
    const first = vertices[0].point;
    if (samePoint(this.endpoint, first)) vertices.pop();
    else if (closure === "tangent") {
      vertices[vertices.length - 1] = this.#segmentVertices(this.#segment({ kind: "tangent", end: first }))[0];
    } else lineFrame({ start: this.endpoint, end: first });
    if (vertices.length < 2 || (vertices.length === 2 && vertices.every(vertex => vertex.bulge === 0))) {
      throw new GeometryDomainError("Close needs three vertices, or two vertices with a curved segment.");
    }
    return { kind: "polyline", vertices, closed: true };
  }
}
