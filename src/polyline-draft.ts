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
  | { kind: "angle"; angle: number; end: Point };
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
  if (!c) throw new GeometryDomainError("A tangent arc needs an endpoint off the inherited tangent line.");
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

function authoredPoint(point: Point): Point {
  return Object.freeze({ x: finite(point.x), y: finite(point.y) });
}

export class PolylineDraft {
  #vertices: PolylineVertex[];
  #through?: Point;

  constructor(start: Point) {
    this.#vertices = [Object.freeze({ point: authoredPoint(start), bulge: 0 })];
  }

  get vertices(): readonly PolylineVertex[] { return this.#vertices.slice(); }
  get start(): Point { return this.#vertices[0].point; }
  get endpoint(): Point { return this.#vertices.at(-1)!.point; }
  get pendingThrough(): Point | undefined { return this.#through; }
  get inputReference(): Point { return this.#through ?? this.endpoint; }
  get hasSegment(): boolean { return this.#vertices.length > 1; }

  pickThrough(point: Point) {
    if (samePoint(this.endpoint, point)) throw new GeometryDomainError("Choose a through point distinct from the arc start.");
    this.#through = authoredPoint(point);
  }

  clearIncomplete() { this.#through = undefined; }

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
