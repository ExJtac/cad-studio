import { encloseLatticeLength, exactDelta, finite, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { nativeArcTangent, type ExactVector } from "./arc-construction.ts";
import type { CadDocument, Entity, Point, Shape } from "./cad.ts";
import { arcPointAt } from "./geometry.ts";
import { polylineSegments } from "./polyline.ts";

type PathShape = Extract<Shape, { kind: "line" | "arc" | "polyline" }>;
type PathEntity = Extract<Entity, PathShape>;
type ContinuationFrame = Readonly<{ kind: PathShape["kind"]; point: Point; tangent: ExactVector }>;
type AuthoredPath = Readonly<{ entity: PathEntity; clockwise: boolean }>;
const unit = lattice(1);
const precision = "The tangent line cannot preserve its length and direction at available coordinate precision. Try a different length or move the drawing nearer the origin.";
const sublattice = 1n << 128n;
const accuracy = 1n << 26n; // Relative component budget: sqrt(EPSILON).

function isPath(shape: Shape | Entity): shape is PathShape {
  return shape.kind === "line" || shape.kind === "arc" || shape.kind === "polyline";
}

export class AuthoredContinuation {
  #source?: AuthoredPath;

  record(entity: Entity | undefined, clockwise = false) {
    this.#source = entity && isPath(entity) && !(entity.kind === "polyline" && entity.closed)
      ? { entity, clockwise } : undefined;
  }

  current(drawing: CadDocument): AuthoredPath | undefined {
    const source = this.#source;
    if (source && (!drawing.entities.includes(source.entity) ||
      !drawing.layers.some(layer => layer.id === source.entity.layerId && layer.visible))) {
      this.clear();
    }
    return this.#source;
  }

  clear() {
    this.#source = undefined;
  }
}

export function continuationFrame(source: Shape, clockwise = false): ContinuationFrame {
  if (!isPath(source)) throw new GeometryDomainError("Draw a line, open polyline or arc before continuing.");
  if (source.kind === "polyline" && source.closed) throw new GeometryDomainError("A closed polyline has no continuation endpoint.");
  if (source.kind === "line") return { kind: "line", point: source.end, tangent: exactDelta(source.end, source.start) };
  if (source.kind === "arc") {
    const parameter = clockwise ? 0 : 1;
    const basis = nativeArcTangent(source, parameter, clockwise);
    return { kind: "arc", point: arcPointAt(source, parameter), tangent: { x: lattice(basis.x), y: lattice(basis.y) } };
  }
  const segment = polylineSegments(source).at(-1);
  if (!segment) throw new GeometryDomainError("Draw at least one polyline segment before continuing.");
  const delta = exactDelta(segment.end, segment.start);
  if (segment.kind === "line") return { kind: "polyline", point: segment.end, tangent: delta };
  const b = lattice(segment.bulge);
  // Rotate the exact chord by 2 atan(b). The common positive denominator
  // cancels for a direction vector, so even a very shallow bulge survives.
  const cosine = unit * unit - b * b;
  const sine = 2n * unit * b;
  return { kind: "polyline", point: segment.end, tangent: {
    x: cosine * delta.x - sine * delta.y,
    y: sine * delta.x + cosine * delta.y,
  } };
}

export function tangentLineFromVector(start: Point, tangent: ExactVector, length: number): Extract<Shape, { kind: "line" }> {
  if (!Number.isFinite(length) || length <= 0) throw new GeometryDomainError("Enter a finite positive tangent line length.");
  const distance = lattice(length);
  const normSquared = tangent.x * tangent.x + tangent.y * tangent.y;
  if (!normSquared) throw new GeometryDomainError("The continuation source has no terminal direction.");
  const endpoint = (origin: number, direction: bigint) => {
    const initial = lattice(finite(origin));
    const component = direction * distance;
    const [lo, hi] = encloseLatticeLength(component * component, normSquared, sublattice);
    const sign = direction < 0n ? -1n : 1n;
    const base = initial * sublattice;
    const a = roundLatticeRatio(base + sign * lo, sublattice);
    const b = roundLatticeRatio(base + sign * hi, sublattice);
    if (a !== b) throw new GeometryDomainError(precision);
    const actual = sign * (lattice(a) - initial);
    const realizedSquared = (actual * accuracy) ** 2n * normSquared;
    if ((direction !== 0n && actual <= 0n) || realizedSquared < (component * (accuracy - 1n)) ** 2n ||
        realizedSquared > (component * (accuracy + 1n)) ** 2n) throw new GeometryDomainError(precision);
    return a;
  };
  return { kind: "line", start, end: { x: endpoint(start.x, tangent.x), y: endpoint(start.y, tangent.y) } };
}
