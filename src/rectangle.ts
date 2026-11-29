import { coordinateStep, finite, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import { angleComponents } from "./angles.ts";
import type { Point } from "./cad.ts";
import { polylineSegments, type Polyline } from "./polyline.ts";

export type RectangleDefinition =
  | Readonly<{ kind: "corners"; opposite: Point }>
  | Readonly<{ kind: "dimensions"; length: number; width: number }>
  | Readonly<{ kind: "area"; area: number; knownSide: "length" | "width"; size: number }>;
export type RectangleCorner =
  | Readonly<{ kind: "sharp" }>
  | Readonly<{ kind: "fillet"; radius: number }>
  | Readonly<{ kind: "chamfer"; dx: number; dy: number }>;
export type RectangleQuadrant = "++" | "+-" | "-+" | "--";
export type RectangleOptions = Readonly<{ rotation?: number; quadrant?: RectangleQuadrant; corner?: RectangleCorner }>;

type ExactPoint = Readonly<{ x: bigint; y: bigint }>;
type Local = Readonly<{ length: bigint; width: bigint; divisor: bigint; quadrant: RectangleQuadrant }>;
type Corner = Readonly<{ x: bigint; y: bigint; radius: number; loss: bigint }>;
type LocalVertex = ExactPoint & Readonly<{ bulge: number }>;

const unit = lattice(1);
const relativeSquared = 1n << 52n; // Linear fidelity is sqrt(EPSILON).
const precision = "The rectangle cannot retain its dimensions or corners at available coordinate precision. Move it nearer the origin or use a representable size.";
const quarterBulge = Math.tan(Math.PI / 8);
const exactPoint = (point: Point): ExactPoint => ({ x: lattice(finite(point.x)), y: lattice(finite(point.y)) });
const subtract = (a: ExactPoint, b: ExactPoint): ExactPoint => ({ x: a.x - b.x, y: a.y - b.y });
const squared = ({ x, y }: ExactPoint) => x * x + y * y;
const signedArea = (a: ExactPoint, b: ExactPoint) => a.x * b.y - a.y * b.x;
const absolute = (value: bigint) => value < 0n ? -value : value;

function dimension(value: number, label: string): bigint {
  if (!Number.isFinite(value) || value <= 0) throw new GeometryDomainError(`${label} must be finite and positive.`);
  return lattice(value);
}

function setback(value: number, label: string): bigint {
  if (!Number.isFinite(value) || value < 0) throw new GeometryDomainError(`${label} must be finite and nonnegative.`);
  return lattice(value);
}

function cornerFacts(corner: RectangleCorner): Corner {
  // Area loss is in lattice-squared units with one shared extra unit divisor.
  if (corner.kind === "fillet") {
    const radius = setback(corner.radius, "Fillet radius");
    return { x: radius, y: radius, radius: corner.radius, loss: lattice(4 - Math.PI) * radius * radius };
  }
  if (corner.kind === "chamfer") {
    const x = setback(corner.dx, "X chamfer setback");
    const y = setback(corner.dy, "Y chamfer setback");
    if (x && y) return { x, y, radius: 0, loss: 2n * x * y * unit };
  }
  return { x: 0n, y: 0n, radius: 0, loss: 0n };
}

function projectSides(delta: ExactPoint, axis: ExactPoint): ExactPoint {
  return { x: delta.x * axis.x + delta.y * axis.y, y: signedArea(axis, delta) };
}

function quadrantOf({ x, y }: ExactPoint): RectangleQuadrant {
  return x > 0n ? (y > 0n ? "++" : "+-") : (y > 0n ? "-+" : "--");
}

export function rectanglePlacementQuadrant(start: Point, pick: Point, rotation = 0): RectangleQuadrant {
  const axis = exactPoint(angleComponents(finite(rotation)));
  const sides = projectSides(subtract(exactPoint(pick), exactPoint(start)), axis);
  // A pick on a rotated axis can round onto either side. Enclose its
  // rounding cell using the larger spacing at exponent boundaries.
  const stepX = lattice(coordinateStep(pick.x));
  const stepY = lattice(coordinateStep(pick.y));
  const uncertainX = absolute(axis.x) * stepX + absolute(axis.y) * stepY;
  const uncertainY = absolute(axis.y) * stepX + absolute(axis.x) * stepY;
  if (2n * absolute(sides.x) <= uncertainX || 2n * absolute(sides.y) <= uncertainY) {
    throw new GeometryDomainError("Pick away from the rectangle's local axes to choose a quadrant.");
  }
  return quadrantOf(sides);
}

function localSides(start: ExactPoint, definition: RectangleDefinition, axis: ExactPoint, corner: Corner,
  quadrant?: RectangleQuadrant): Local {
  if (definition.kind === "corners") {
    if (quadrant !== undefined) throw new GeometryDomainError("Opposite corners already determine the rectangle quadrant.");
    const sides = projectSides(subtract(exactPoint(definition.opposite), start), axis);
    if (!sides.x || !sides.y) throw new GeometryDomainError("Opposite corners must span both local axes.");
    return { length: absolute(sides.x) * unit, width: absolute(sides.y) * unit,
      divisor: squared(axis), quadrant: quadrantOf(sides) };
  }
  const placement = quadrant ?? "++";
  if (!["++", "+-", "-+", "--"].includes(placement)) throw new GeometryDomainError("Choose a quadrant from ++, +-, -+ or --.");
  if (definition.kind === "dimensions") {
    return { length: dimension(definition.length, "Length"), width: dimension(definition.width, "Width"), divisor: 1n, quadrant: placement };
  }
  const area = dimension(definition.area, "Enclosed area");
  const size = dimension(definition.size, "Known side");
  if (definition.knownSide !== "length" && definition.knownSide !== "width") throw new GeometryDomainError("Choose a known length or width.");
  // (area + loss) / side, before any floating-point product or division.
  // This avoids overflow/underflow even for very large or narrow rectangles.
  const gross = area * unit * unit + corner.loss;
  const divisor = unit * size;
  return definition.knownSide === "length"
    ? { length: size * divisor, width: gross, divisor, quadrant: placement }
    : { length: gross, width: size * divisor, divisor, quadrant: placement };
}

function localOutline(local: Local, corner: Corner): readonly LocalVertex[] {
  const { length, width, divisor, quadrant } = local;
  const x = corner.x * divisor;
  const y = corner.y * divisor;
  if (2n * x > length || 2n * y > width) {
    throw new GeometryDomainError("Corner setbacks exceed the rectangle sides. Use smaller corners or larger sides.");
  }
  const signX = quadrant[0] === "+" ? 1n : -1n;
  const signY = quadrant[1] === "+" ? 1n : -1n;
  const bulge = corner.radius ? (signX === signY ? quarterBulge : -quarterBulge) : 0;
  const v = (u: bigint, w: bigint, curve = 0): LocalVertex => ({
    x: signX * u, y: signY * w, bulge: curve,
  });
  if (!x || !y) return [v(0n, 0n), v(length, 0n), v(length, width), v(0n, width)];
  const outline = [
    v(0n, y, bulge), v(x, 0n),
    v(length - x, 0n, bulge), v(length, y),
    v(length, width - y, bulge), v(length - x, width),
    v(x, width, bulge), v(0n, width - y),
  ];
  // Equal local coordinates can only occur on generated straight spans.
  // Keep the following vertex, which owns the next bulge (also at the seam).
  return outline.filter((vertex, i) => {
    const next = outline[(i + 1) % outline.length];
    return vertex.bulge !== 0 || vertex.x !== next.x || vertex.y !== next.y;
  });
}

function worldOutline(start: ExactPoint, axis: ExactPoint, local: Local, corners: Corner, points: readonly LocalVertex[]): Polyline {
  const divisor = local.divisor * unit;
  const rotate = (point: ExactPoint): ExactPoint => ({
    x: point.x * axis.x - point.y * axis.y, y: point.x * axis.y + point.y * axis.x,
  });
  // Bound each component against its own feature. Long-axis rounding need
  // not erase a narrow perpendicular side or small independent setback.
  const fullAxisSquared = squared(axis);
  const xLimit = ((corners.x ? corners.x * local.divisor : local.length) * unit) ** 2n * fullAxisSquared;
  const yLimit = ((corners.y ? corners.y * local.divisor : local.width) * unit) ** 2n * fullAxisSquared;
  const projected = points.map(point => {
    const rotated = rotate(point);
    const x = start.x * divisor + rotated.x;
    const y = start.y * divisor + rotated.y;
    const world = { x: roundLatticeRatio(x, divisor), y: roundLatticeRatio(y, divisor) };
    const error = { x: lattice(world.x) * divisor - x, y: lattice(world.y) * divisor - y };
    const components = projectSides(error, axis);
    if (components.x ** 2n * relativeSquared > xLimit || components.y ** 2n * relativeSquared > yLimit) {
      throw new GeometryDomainError(precision);
    }
    return { point: world, bulge: point.bulge, exact: exactPoint(world) };
  });

  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    const expected = rotate(subtract(points[j], points[i]));
    const actual = subtract(projected[j].exact, projected[i].exact);
    const error = { x: actual.x * divisor - expected.x, y: actual.y * divisor - expected.y };
    if (!squared(actual) || squared(error) * relativeSquared > squared(expected)) throw new GeometryDomainError(precision);
  }
  return { kind: "polyline", closed: true, vertices: projected.map(({ point, bulge }) => ({ point, bulge })) };
}

function realizedArea(polyline: Polyline, local: Local, corner: Corner): number | undefined {
  const origin = exactPoint(polyline.vertices[0].point);
  let twiceArea = 0n;
  for (const segment of polylineSegments(polyline)) {
    const a = subtract(exactPoint(segment.start), origin);
    const b = subtract(exactPoint(segment.end), origin);
    twiceArea += signedArea(a, b) * unit;
    if (segment.kind !== "arc") continue;
    if (Math.abs(segment.arc.radius / corner.radius - 1) > Math.sqrt(Number.EPSILON)) {
      throw new GeometryDomainError(precision);
    }
    // For the generated quarter arcs, area2/chord² = (sweep - sin(sweep))
    // / (4 sin²(sweep/2)). The chord is evaluated on the stored vertices.
    const sweep = 4 * Math.atan(segment.bulge);
    const factor = (sweep - Math.sin(sweep)) / (4 * Math.sin(sweep / 2) ** 2);
    twiceArea += squared(subtract(b, a)) * lattice(factor);
  }
  const orientation = local.quadrant[0] === local.quadrant[1] ? 1n : -1n;
  const actual = twiceArea * orientation;
  const divisorSquared = local.divisor * local.divisor;
  const expected = 2n * (local.length * local.width * unit - corner.loss * divisorSquared);
  const error = actual * divisorSquared - expected;
  if (actual <= 0n || expected <= 0n || error * error * relativeSquared > expected * expected) {
    throw new GeometryDomainError(precision);
  }
  try {
    return roundLatticeRatio(actual, 2n * unit * unit) || undefined;
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
    return undefined;
  }
}

export function rectangleConstruction(start: Point, definition: RectangleDefinition, options: RectangleOptions = {}) {
  const anchor = exactPoint(start);
  const axis = exactPoint(angleComponents(finite(options.rotation ?? 0)));
  const corner = cornerFacts(options.corner ?? { kind: "sharp" });
  const local = localSides(anchor, definition, axis, corner, options.quadrant);
  const outline = localOutline(local, corner);
  const polyline = worldOutline(anchor, axis, local, corner, outline);
  const area = realizedArea(polyline, local, corner);
  return {
    polyline,
    length: roundLatticeRatio(local.length, local.divisor),
    width: roundLatticeRatio(local.width, local.divisor),
    area,
  };
}
