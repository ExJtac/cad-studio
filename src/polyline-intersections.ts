import { splineSupportContacts } from "./spline-contacts.ts";
import type { Spline } from "./spline.ts";
import { commonBernsteinRoot, compareFraction, exactBezierPointAt, sameExactBezierPoint, splitExactBezier, type ExactBezierPole, type Fraction } from "./bernstein.ts";
import { angularDomainRelation, circularDegreeSide, coincidentEllipseDomain, compareConicContactOrder, conicContactFromOtherChart, conicSupportContacts, ellipseAngularDomain, ellipseFiniteAdmission, contactLinearSign, contactPolynomial, contactWedge, patchSupportContacts, refineConicContact, resolveContact, contactMidpoint, contactPoint, sameContactRoot, sameParameterizedContact,
  type ContactAdmission, type ContactSide, type ConicContactCell, type EllipseContactCell, type EllipseContactSupport,
  type AngularDomain, type ExactCircleSupport } from "./ellipse-contacts.ts";
import { enclosedDegreeDirections } from "./fixed-trig.ts";
import { isFullEllipse, type Ellipse } from "./ellipse.ts";
import { ellipseBasis, ellipseDirections, type RationalConicFrame } from "./ellipse-chart.ts";
import { encloseLatticeLength, exactDelta, lattice, roundLatticeRatio } from "./analytic.ts";
import { includesArcAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { pointAtEdge, type EdgeParameter, type ProjectableEdge } from "./curve-projection.ts";
import { arcEndpoints, direction, samePoint } from "./geometry.ts";
import { compareParameters } from "./path-slice.ts";
import { polylineSegments, type PolylineSegment } from "./polyline.ts";

type Vector = ReturnType<typeof exactDelta>;
type Line = Extract<PolylineSegment, { kind: "line" }>;
type Curved = Exclude<ProjectableEdge, Line>;
type CircleSupport = ExactCircleSupport;
export type OffsetRoundSupport = Readonly<{ center: Point; radius: number; first: Vector; last: Vector }>;
type ContactSupports = Readonly<{ first?: OffsetRoundSupport; second?: OffsetRoundSupport }>;
type ExactPoint = Readonly<{ numerator: Vector; denominator: bigint }>;
type LineSupport = Readonly<{ origin: ExactPoint; direction: Vector }>;
type TargetSpan = "trim" | "start" | "end";
type AngularOrder = Readonly<{ ray: Vector; lower: Vector; upper: Vector }>;
type Cut = Readonly<{
  parameter: EdgeParameter; point: Point; advance?: number; angleOrder?: AngularOrder; contact?: EllipseContactCell;
  lineOrder?: Readonly<{ lower: EdgeParameter; upper: EdgeParameter; source?: ConicContactCell; support?: EllipseContactSupport }>;
}>;
type LineRoot = Readonly<{ low: bigint; high: bigint; denominator: bigint }>;
type RootHit = Readonly<{ point: ExactPoint; lower: ExactPoint; upper: ExactPoint }>;

const unit = lattice(1);
const rootScale = 1n << 128n;
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y;
const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x;
const multiply = (a: Vector, scale: bigint) => ({ x: a.x * scale, y: a.y * scale });
const subtract = (a: Vector, b: Vector) => ({ x: a.x - b.x, y: a.y - b.y });
const exact = (point: Point) => ({ x: lattice(point.x), y: lattice(point.y) });
const exactPoint = (point: Point): ExactPoint => ({ numerator: exact(point), denominator: 1n });
export const intersectionPrecision = "The boundary intersections cannot be resolved at available coordinate precision. Move the geometry nearer the origin or choose a different boundary.";
const precision = intersectionPrecision;
const overlap = "Coincident boundaries overlap the target and cannot define an isolated cut.";

const absolute = (value: bigint) => value < 0n ? -value : value;
function gcd(a: bigint, b: bigint): bigint {
  a = absolute(a);
  b = absolute(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function circleSupport(edge: Curved, ideal?: OffsetRoundSupport): CircleSupport {
  if (ideal) return { center: exact(ideal.center), denominator: 1n, squaredRadius: lattice(ideal.radius) ** 2n };
  if (edge.kind === "round") {
    return { center: exact(edge.arc.center), denominator: 1n, squaredRadius: lattice(edge.arc.radius) ** 2n };
  }
  const b = lattice(edge.bulge);
  const chord = exactDelta(edge.end, edge.start);
  const denominator = 8n * unit * (b < 0n ? -b : b);
  const centerShift = 2n * (b < 0n ? -1n : 1n) * (unit * unit - b * b);
  return {
    center: {
      x: (lattice(edge.start.x) + lattice(edge.end.x)) * (denominator / 2n) - chord.y * centerShift,
      y: (lattice(edge.start.y) + lattice(edge.end.y)) * (denominator / 2n) + chord.x * centerShift,
    },
    denominator,
    squaredRadius: dot(chord, chord) * (2n * (unit * unit + b * b)) ** 2n,
  };
}

export type FiniteBoundary = ProjectableEdge | Ellipse;
export type EditingBoundary = FiniteBoundary | Spline;

export function editingBoundaries(inputs: readonly Shape[]): EditingBoundary[] {
  if (!inputs.length) throw new Error("Select at least one other visible boundary.");
  return inputs.flatMap((shape): readonly EditingBoundary[] => {
    if (shape.kind === "line" || shape.kind === "ellipse" || shape.kind === "spline") return [shape];
    if (shape.kind === "arc") return [{ kind: "round", arc: shape }];
    if (shape.kind === "circle") {
      return [{ kind: "round", arc: { ...shape, kind: "arc", startAngle: 0, sweepAngle: 360 } }];
    }
    if (shape.kind === "polyline") return polylineSegments(shape);
    throw new Error("Use lines, arcs, circles, polylines or ellipses as boundaries.");
  });
}

export function finiteBoundaries(inputs: readonly Shape[]): FiniteBoundary[] {
  return editingBoundaries(inputs).map(boundary => {
    if (boundary.kind === "spline") throw new Error("Spline-to-spline intersections are unavailable. Choose a line or conic boundary.");
    return boundary;
  });
}

const lineSupport = (line: Line): LineSupport => ({ origin: exactPoint(line.start), direction: exactDelta(line.end, line.start) });

function linePoint(line: LineSupport, numerator: bigint, denominator: bigint): ExactPoint {
  return {
    numerator: {
      x: line.origin.numerator.x * denominator + line.direction.x * numerator,
      y: line.origin.numerator.y * denominator + line.direction.y * numerator,
    },
    denominator: line.origin.denominator * denominator,
  };
}

function rounded(point: ExactPoint): Point {
  return {
    x: roundLatticeRatio(point.numerator.x, point.denominator),
    y: roundLatticeRatio(point.numerator.y, point.denominator),
  };
}

// Intersect x = (O + tD) / d with an exact rational supporting circle.
// The discriminant sign decides tangency, then the square root stays
// enclosed until finite-range and output rounding decisions are made.
function circleRoots(line: LineSupport, circle: CircleSupport): LineRoot[] {
  const fromCenter = subtract(multiply(line.origin.numerator, circle.denominator),
    multiply(circle.center, line.origin.denominator));
  const direction = multiply(line.direction, circle.denominator);
  return quadraticRoots(dot(direction, direction), dot(direction, fromCenter),
    dot(fromCenter, fromCenter) - circle.squaredRadius * line.origin.denominator ** 2n);
}

// Identical implicit restrictions can be encoded at different scales.
// Primitive coefficients give identical isolations on this target line.
function quadraticRoots(a: bigint, b: bigint, c: bigint): LineRoot[] {
  const common = gcd(gcd(a, b), c);
  a /= common;
  b /= common;
  c /= common;
  const discriminant = b * b - a * c;
  if (discriminant < 0n) return [];
  if (discriminant === 0n) return [{ low: -b, high: -b, denominator: a }];
  const [lo, hi] = encloseLatticeLength(discriminant, 1n, rootScale);
  const center = -b * rootScale;
  const denominator = a * rootScale;
  return [{ low: center - hi, high: center - lo, denominator }, { low: center + lo, high: center + hi, denominator }];
}

function lineContains(parameter: EdgeParameter, span: TargetSpan): boolean {
  if (span === "start") return compareParameters(parameter, 0) < 0;
  if (span === "end") return compareParameters(parameter, 1) > 0;
  return compareParameters(parameter, 0) >= 0 && compareParameters(parameter, 1) <= 0;
}

function admitsRoot(root: LineRoot, span: TargetSpan): boolean {
  const lower = { numerator: root.low, denominator: root.denominator };
  const upper = { numerator: root.high, denominator: root.denominator };
  const a = lineContains(lower, span);
  const b = lineContains(upper, span);
  if (a !== b) {
    // A non-exact root is strictly between its enclosure endpoints.
    if (root.low === 0n || root.low === root.denominator) return b;
    if (root.high === 0n || root.high === root.denominator) return a;
    throw new Error(precision);
  }
  return a;
}

function rootHit(line: LineSupport, root: LineRoot): RootHit {
  const lower = linePoint(line, root.low, root.denominator);
  const upper = root.low === root.high ? lower : linePoint(line, root.high, root.denominator);
  const point = lower === upper ? lower : linePoint(line, root.low + root.high, 2n * root.denominator);
  return { point, lower, upper };
}

function roundedHit(hit: RootHit): Point {
  const lower = rounded(hit.lower);
  if (hit.lower !== hit.upper && !samePoint(lower, rounded(hit.upper))) throw new Error(precision);
  return lower;
}

function enclosedAdmission(hit: RootHit, admits: (point: ExactPoint) => boolean): boolean {
  const lower = admits(hit.lower);
  if (hit.lower !== hit.upper && lower !== admits(hit.upper)) throw new Error(precision);
  return lower;
}

const rootParameter = (root: LineRoot): EdgeParameter => root.high === 0n ? 0 : root.low === root.denominator ? 1
  : { numerator: root.low + root.high, denominator: 2n * root.denominator };

function lineCut(target: PolylineSegment, parameter: EdgeParameter, point: Point): Cut {
  if ((compareParameters(parameter, 0) !== 0 && samePoint(point, target.start)) ||
      (compareParameters(parameter, 1) !== 0 && samePoint(point, target.end))) throw new Error(precision);
  return { parameter, point };
}

function lineLineSupport(target: Line, boundary: Line) {
  const line = lineSupport(target);
  const other = exactDelta(boundary.end, boundary.start);
  const displacement = exactDelta(boundary.start, target.start);
  let denominator = cross(line.direction, other);
  if (denominator === 0n) {
    return { kind: "parallel" as const, coincident: cross(line.direction, displacement) === 0n };
  }
  let first = cross(displacement, other);
  let second = cross(displacement, line.direction);
  if (denominator < 0n) { denominator = -denominator; first = -first; second = -second; }
  return {
    kind: "point" as const,
    first: { numerator: first, denominator },
    second: { numerator: second, denominator },
    point: linePoint(line, first, denominator),
  };
}

function lineLineCuts(target: Line, boundary: Line, span: TargetSpan): Cut[] {
  const support = lineLineSupport(target, boundary);
  if (support.kind === "parallel") {
    if (!support.coincident) return [];
    const along = exactDelta(target.end, target.start);
    const denominator = dot(along, along);
    const first = dot(along, exactDelta(boundary.start, target.start));
    const last = dot(along, exactDelta(boundary.end, target.start));
    const low = first < last ? first : last;
    const high = first > last ? first : last;
    if (span !== "trim") {
      if (span === "start" ? low < 0n : high > denominator) throw new Error(overlap);
      return [];
    }
    const start = low < 0n ? 0n : low;
    const end = high > denominator ? denominator : high;
    if (start < end) throw new Error(overlap);
    if (start === end) return [start === 0n ? { parameter: 0, point: target.start } : { parameter: 1, point: target.end }];
    return [];
  }
  if (!lineContains(support.second, "trim") || !lineContains(support.first, span)) return [];
  const { numerator, denominator } = support.first;
  const parameter = numerator === 0n ? 0 : numerator === denominator ? 1 : support.first;
  return [{ ...lineCut(target, parameter, rounded(support.point)), lineOrder: { lower: parameter, upper: parameter, support: boundary } }];
}

function relativeRay(point: ExactPoint, circle: CircleSupport): Vector {
  return subtract(multiply(point.numerator, circle.denominator), multiply(circle.center, point.denominator));
}

const orientedRay = (a: Vector, b: Vector, sign: bigint): Vector => ({ x: dot(a, b), y: cross(a, b) * sign });

function rayAngle({ x, y }: Vector): number {
  const magnitude = absolute(x) > absolute(y) ? absolute(x) : absolute(y);
  const turn = Math.atan2(roundLatticeRatio(y * unit, magnitude), roundLatticeRatio(x * unit, magnitude));
  return turn < 0 ? turn + 2 * Math.PI : turn;
}

function compareRays(a: Vector, b: Vector): number {
  const half = (ray: Vector) => ray.y < 0n || (ray.y === 0n && ray.x < 0n) ? 1 : 0;
  const order = half(a) - half(b);
  if (order) return order;
  const side = cross(a, b);
  return side > 0n ? -1 : side < 0n ? 1 : 0;
}

export function compareExtensionCuts(a: Cut, b: Cut, endpoint: "start" | "end"): number {
  if (a.angleOrder && b.angleOrder) return compareRays(a.angleOrder.ray, b.angleOrder.ray);
  return (endpoint === "start" ? -1 : 1) * compareParameters(a.parameter, b.parameter);
}

export function validateNearestExtensionCut(nearest: Cut, other: Cut, endpoint: "start" | "end"): void {
  const order = compareExtensionCuts(nearest, other, endpoint);
  if ((order === 0) !== samePoint(nearest.point, other.point)) throw new Error(precision);
  if (order === 0) return;
  if (nearest.angleOrder && other.angleOrder) {
    if (compareRays(nearest.angleOrder.upper, other.angleOrder.lower) > 0) throw new Error(precision);
    return;
  }
  const a = nearest.lineOrder;
  const b = other.lineOrder;
  const edgeA = (endpoint === "start" ? a?.lower : a?.upper) ?? nearest.parameter;
  const edgeB = (endpoint === "start" ? b?.upper : b?.lower) ?? other.parameter;
  if ((endpoint === "start" ? -1 : 1) * compareParameters(edgeA, edgeB) > 0) throw new Error(precision);
}

function atVertex(point: ExactPoint, vertex: Point): boolean {
  const delta = subtract(point.numerator, multiply(exact(vertex), point.denominator));
  return delta.x === 0n && delta.y === 0n;
}

type Bulged = Extract<PolylineSegment, { kind: "arc" }>;
function bulgedRays(edge: Bulged, support: CircleSupport, point: ExactPoint, ideal?: OffsetRoundSupport) {
  const radial = relativeRay(point, support);
  const first = ideal?.first ?? relativeRay(exactPoint(edge.start), support);
  const last = ideal?.last ?? relativeRay(exactPoint(edge.end), support);
  const sign = edge.bulge < 0 ? -1n : 1n;
  const afterStart = cross(first, radial) * sign >= 0n;
  const beforeEnd = cross(radial, last) * sign >= 0n;
  const inside = Math.abs(edge.bulge) > 1 ? afterStart || beforeEnd : afterStart && beforeEnd;
  return { radial, first, last, sign, inside };
}

function curvedParameter(edge: Curved, support: CircleSupport, point: ExactPoint, ideal?: OffsetRoundSupport): number | undefined {
  if (edge.kind === "round") {
    const p = rounded(point);
    if (edge.arc.sweepAngle === 360 || includesArcAngle(edge.arc, direction(edge.arc.center, p))) return .5;
    const [start, end] = arcEndpoints(edge.arc);
    return samePoint(start, p) || samePoint(end, p) ? .5 : undefined;
  }
  if (atVertex(point, edge.start)) return 0;
  if (atVertex(point, edge.end)) return 1;
  const { radial, first, last, sign, inside } = bulgedRays(edge, support, point, ideal);
  if (ideal) {
    if (cross(first, radial) === 0n && dot(first, radial) > 0n) return 0;
    if (cross(last, radial) === 0n && dot(last, radial) > 0n) return 1;
  }
  if (!inside) return;
  const parameter = rayAngle(orientedRay(first, radial, sign)) / (4 * Math.atan(Math.abs(edge.bulge)));
  if (!(parameter > 0 && parameter < 1)) throw new Error(precision);
  return parameter;
}

function outsideBulgedSpan(edge: Bulged, support: CircleSupport, point: ExactPoint): boolean {
  return !atVertex(point, edge.start) && !atVertex(point, edge.end) && !bulgedRays(edge, support, point).inside;
}

export function sameCurveRay(edge: Bulged, a: Point, b: Point): boolean {
  const circle = circleSupport(edge);
  const first = relativeRay(exactPoint(a), circle);
  const second = relativeRay(exactPoint(b), circle);
  return cross(first, second) === 0n && dot(first, second) > 0n;
}

function arcCut(target: Bulged, support: CircleSupport, hit: RootHit, span: TargetSpan): Cut[] {
  if (span === "trim") {
    if (!enclosedAdmission(hit, point => curvedParameter(target, support, point) !== undefined)) return [];
    const parameter = curvedParameter(target, support, hit.point)!;
    return [lineCut(target, parameter, roundedHit(hit))];
  }
  if (!enclosedAdmission(hit, point => outsideBulgedSpan(target, support, point))) return [];
  const { radial, first, last, sign } = bulgedRays(target, support, hit.point);
  const endpointRay = span === "start" ? first : last;
  const direction = span === "start" ? -sign : sign;
  const ray = orientedRay(endpointRay, radial, direction);
  const advance = rayAngle(ray);
  const limits = [hit.lower, hit.upper].map(point => orientedRay(endpointRay, relativeRay(point, support), direction));
  const [lower, upper] = limits.sort(compareRays);
  const increment = lattice(advance);
  const sweep = lattice(4 * Math.atan(Math.abs(target.bulge)));
  if (increment === 0n) throw new Error(precision);
  const parameter = { numerator: span === "start" ? -increment : sweep + increment, denominator: sweep };
  return [{ ...lineCut(target, parameter, roundedHit(hit)), advance, angleOrder: { ray, lower, upper } }];
}

function equationLine(normal: Vector, offset: bigint): LineSupport {
  // One exact support independent of cutter endpoints, traversal or scale.
  const magnitude = gcd(gcd(normal.x, normal.y), offset);
  const divisor = normal.x < 0n || (normal.x === 0n && normal.y < 0n) ? -magnitude : magnitude;
  normal = { x: normal.x / divisor, y: normal.y / divisor };
  offset /= divisor;
  return {
    origin: { numerator: multiply(normal, offset), denominator: dot(normal, normal) },
    direction: { x: -normal.y, y: normal.x },
  };
}

function admitsLinePoint(boundary: Line, point: ExactPoint): boolean {
  const direction = exactDelta(boundary.end, boundary.start);
  const along = dot(direction, subtract(point.numerator, multiply(exact(boundary.start), point.denominator)));
  return along >= 0n && along <= dot(direction, direction) * point.denominator;
}

function radicalAxis(first: CircleSupport, second: CircleSupport): LineSupport | null | undefined {
  const diff = subtract(multiply(second.center, first.denominator), multiply(first.center, second.denominator));
  const firstPower = dot(first.center, first.center) - first.squaredRadius;
  const secondPower = dot(second.center, second.center) - second.squaredRadius;
  const offset = secondPower * first.denominator ** 2n - firstPower * second.denominator ** 2n;
  if (diff.x === 0n && diff.y === 0n) return offset === 0n ? null : undefined;
  return equationLine(multiply(diff, 2n * first.denominator * second.denominator), offset);
}

function coincidentCuts(target: Bulged, boundary: Curved, a: CircleSupport, b: CircleSupport, span: TargetSpan): Cut[] {
  if (boundary.kind === "round" && boundary.arc.sweepAngle === 360) throw new Error(overlap);
  if (span !== "trim") {
    const boundaryPoints = [pointAtEdge(boundary, 0), pointAtEdge(boundary, .5), pointAtEdge(boundary, 1)];
    if (boundaryPoints.some(point => outsideBulgedSpan(target, a, exactPoint(point)))) throw new Error(overlap);
    // A boundary whose endpoints lie inside the old arc can still straddle
    // its complement. Either original endpoint lying strictly inside the
    // boundary proves such overlap. An exact endpoint touch alone is allowed.
    for (const point of [target.start, target.end]) {
      if (samePoint(boundaryPoints[0], point) || samePoint(boundaryPoints[2], point)) continue;
      const station = curvedParameter(boundary, b, exactPoint(point));
      if (station !== undefined && station > 0 && station < 1) throw new Error(overlap);
    }
    return [];
  }
  const cutPoints: Cut[] = [];
  for (const point of [pointAtEdge(boundary, 0), pointAtEdge(boundary, 1)]) {
    const hit = curvedParameter(target, a, exactPoint(point));
    if (hit === undefined) continue;
    if (hit > 0 && hit < 1) throw new Error(overlap);
    cutPoints.push({ parameter: hit, point });
  }
  for (const point of [target.start, target.end, target.midpoint]) {
    if (boundary.kind === "round") {
      if (!arcEndpoints(boundary.arc).some(end => samePoint(end, point)) &&
          curvedParameter(boundary, b, exactPoint(point)) !== undefined) throw new Error(overlap);
    } else {
      const hit = curvedParameter(boundary, b, exactPoint(point));
      if (hit !== undefined && hit > 0 && hit < 1) throw new Error(overlap);
    }
  }
  return cutPoints;
}

export function boundaryContactSupport(boundary: FiniteBoundary): EllipseContactSupport {
  if (boundary.kind === "line" || boundary.kind === "ellipse") return boundary;
  return { kind: "circle-support", circle: circleSupport(boundary) };
}

const polePoint = (pole: ExactBezierPole): ExactPoint => ({ numerator: { x: pole.x, y: pole.y }, denominator: pole.w });
const degreesTurn = lattice(360);

function lineContactForms(edge: Line) {
  const origin = exact(edge.start);
  const direction = exactDelta(edge.end, edge.start);
  const length2 = dot(direction, direction);
  const along = (pole: ExactBezierPole) => dot(direction, subtract({ x: pole.x, y: pole.y }, multiply(origin, pole.w)));
  const rest = (pole: ExactBezierPole) => length2 * pole.w - along(pole);
  return { along, rest, length2 };
}

function lineContactAdmission(edge: Line, cell: ConicContactCell, span: TargetSpan): ContactAdmission {
  const { along, rest } = lineContactForms(edge);
  if (span === "trim") return contactWedge(false, contactLinearSign(cell, along), contactLinearSign(cell, rest));
  const side = contactLinearSign(cell, span === "start" ? along : rest);
  return side === undefined ? "unresolved" : side < 0 ? "inside" : "outside";
}

function circularContactAdmission(edge: Curved, circle: CircleSupport, cell: ConicContactCell): ContactAdmission {
  const relative = (pole: ExactBezierPole) => relativeRay(polePoint(pole), circle);
  if (edge.kind === "arc") {
    const first = relativeRay(exactPoint(edge.start), circle);
    const last = relativeRay(exactPoint(edge.end), circle);
    const sign = edge.bulge < 0 ? -1n : 1n;
    return contactWedge(Math.abs(edge.bulge) > 1, contactLinearSign(cell, p => sign * cross(first, relative(p))),
      contactLinearSign(cell, p => sign * cross(relative(p), last)));
  }
  const { startAngle, sweepAngle } = edge.arc;
  if (sweepAngle === 360) return "inside";
  const start = lattice(startAngle);
  const end = (start + lattice(sweepAngle)) % degreesTurn;
  const first = circularDegreeSide(cell, start, relative);
  const last = circularDegreeSide(cell, end, relative);
  return contactWedge(sweepAngle > 180, first, last === undefined || last === 0 ? last : last === 1 ? -1 : 1);
}

export function finiteContactAdmission(boundary: FiniteBoundary, cell: ConicContactCell): ContactAdmission {
  if (boundary.kind === "ellipse") return ellipseFiniteAdmission(boundary, cell);
  if (boundary.kind === "line") return lineContactAdmission(boundary, cell, "trim");
  return circularContactAdmission(boundary, circleSupport(boundary), cell);
}

function ellipseLineCuts(edge: Line, boundary: Ellipse, span: TargetSpan): readonly Cut[] {
  const original = [edge.start, edge.end].map(point => ({ ...exact(point), w: 1n }));
  const polynomial = contactPolynomial(boundary, original);
  const [c, middle, last] = polynomial;
  const roots = quadraticRoots(c - 2n * middle + last, middle - c, c);
  const line = lineSupport(edge);
  const pole = (point: ExactPoint): ExactBezierPole => ({ ...point.numerator, w: point.denominator });
  return roots.filter(root => admitsRoot(root, span)).flatMap(root => {
    const hit = rootHit(line, root);
    const [lo, hi] = [root.low, root.high].map(n => ({ n, d: root.denominator }));
    const patch = hit.lower === hit.upper ? [pole(hit.lower)] : [pole(hit.lower), pole(hit.upper)];
    const cell: ConicContactCell = { original, polynomial, bounds: [lo, hi], patch };
    const finite = ellipseFiniteAdmission(boundary, cell);
    if (finite === "outside") return [];
    if (finite === "unresolved") throw new Error(precision);
    return [{ ...lineCut(edge, rootParameter(root), roundedHit(hit)),
      lineOrder: { lower: { numerator: lo.n, denominator: lo.d }, upper: { numerator: hi.n, denominator: hi.d }, support: boundary },
    }];
  });
}

function ellipseBulgeCut(edge: Bulged, circle: CircleSupport, cell: ConicContactCell, span: TargetSpan, point: Point): Cut {
  const midpoint = polePoint(contactMidpoint(cell));
  const radial = relativeRay(midpoint, circle);
  const first = relativeRay(exactPoint(edge.start), circle);
  const last = relativeRay(exactPoint(edge.end), circle);
  const sign = edge.bulge < 0 ? -1n : 1n;
  const base = span === "end" ? last : first;
  const orientation = span === "start" ? -sign : sign;
  if (span === "trim") {
    for (const [index, reference] of [first, last].entries()) {
      if (dot(reference, radial) > 0n && contactLinearSign(cell, p => cross(reference, relativeRay(polePoint(p), circle))) === 0) {
        return index ? { parameter: 1, point: edge.end } : { parameter: 0, point: edge.start };
      }
    }
  }
  const ray = orientedRay(base, radial, orientation);
  const bounds = cell.patch.map(p => orientedRay(base, relativeRay(polePoint(p), circle), orientation)).sort(compareRays);
  const [lower, upper] = [bounds[0], bounds.at(-1)!];
  const advance = rayAngle(ray);
  const sweep = lattice(4 * Math.atan(Math.abs(edge.bulge)));
  const increment = lattice(advance);
  const parameter = { numerator: span === "start" ? -increment : span === "end" ? sweep + increment : increment, denominator: sweep };
  return { ...lineCut(edge, parameter, point), advance, angleOrder: { ray, lower, upper } };
}

export function finiteAngularDomain(boundary: Exclude<FiniteBoundary, Line>, exterior = false): AngularDomain {
  if (boundary.kind === "ellipse") return ellipseAngularDomain(boundary, exterior);
  if (boundary.kind === "round") {
    const degrees = lattice(boundary.arc.startAngle);
    const sweep = lattice(boundary.arc.sweepAngle);
    const rays = (phase: bigint) => {
      const { cos, sin } = enclosedDegreeDirections(phase % degreesTurn, unit);
      return cos.flatMap(x => sin.map(y => ({ x, y })));
    };
    const start = rays(degrees);
    const end = rays(degrees + sweep);
    return { start: exterior ? end : start, end: exterior ? start : end,
      major: exterior ? boundary.arc.sweepAngle < 180 : boundary.arc.sweepAngle > 180,
      full: !exterior && boundary.arc.sweepAngle === 360 };
  }
  const circle = circleSupport(boundary);
  const first = [relativeRay(exactPoint(boundary.start), circle)];
  const last = [relativeRay(exactPoint(boundary.end), circle)];
  const forward = (boundary.bulge > 0) !== exterior;
  return { start: forward ? first : last, end: forward ? last : first,
    major: exterior ? Math.abs(boundary.bulge) < 1 : Math.abs(boundary.bulge) > 1, full: false };
}

export function rejectCoincidentOverlap(target: Exclude<FiniteBoundary, Line>, boundary: FiniteBoundary, exterior: boolean) {
  if (boundary.kind === "line") throw new Error(precision);
  const state = target.kind === "ellipse" && boundary.kind === "ellipse"
    ? coincidentEllipseDomain(target, boundary, exterior)
    : angularDomainRelation(finiteAngularDomain(target, exterior), finiteAngularDomain(boundary));
  if (state === "overlap") throw new Error(overlap);
  if (state === "unresolved") throw new Error(precision);
}

type ContactClip = "trim" | "exterior" | "start" | "end";
type PoleForm = (pole: ExactBezierPole) => bigint;
type CoincidentRoot = { cell: ConicContactCell; side: "left" | "right" | "interior" };

function finiteSeparatorForms(boundary: FiniteBoundary, clip: ContactClip): readonly PoleForm[] | undefined {
  if (boundary.kind === "line") {
    const { along, rest } = lineContactForms(boundary);
    return clip === "start" ? [along] : clip === "end" ? [rest] : [along, rest];
  }
  if (boundary.kind === "ellipse") {
    if (isFullEllipse(boundary)) return [];
    const frame = ellipseBasis(boundary);
    const a2 = dot(frame.major, frame.major);
    const b2 = dot(frame.minor, frame.minor);
    const start = lattice(boundary.startParameter);
    const rays = [ellipseDirections(start), ellipseDirections(start + lattice(boundary.sweepParameter))];
    if (rays.some(({ cos, sin }) => cos[0] !== cos[1] || sin[0] !== sin[1])) return;
    return rays.map(({ cos, sin }) => pole => {
      const delta = { x: pole.x - frame.center.x * pole.w, y: pole.y - frame.center.y * pole.w };
      return cos[0] * dot(delta, frame.minor) * a2 - sin[0] * dot(delta, frame.major) * b2;
    });
  }
  const support = circleSupport(boundary);
  const form = (ray: Vector): PoleForm => pole => cross(ray, relativeRay(polePoint(pole), support));
  if (boundary.kind === "arc") return [form(relativeRay(exactPoint(boundary.start), support)),
    form(relativeRay(exactPoint(boundary.end), support))];
  if (boundary.arc.sweepAngle === 360) return [];
  const start = lattice(boundary.arc.startAngle);
  const end = (start + lattice(boundary.arc.sweepAngle)) % degreesTurn;
  const rays = [enclosedDegreeDirections(start, unit), enclosedDegreeDirections(end, unit)];
  if (rays.some(({ cos, sin }) => cos[0] !== cos[1] || sin[0] !== sin[1])) return;
  return rays.map(({ cos, sin }) => form({ x: cos[0], y: sin[0] }));
}

function compareCoincidentRoots(a: CoincidentRoot, b: CoincidentRoot): number {
  for (;;) {
    if (sameContactRoot(a.cell, b.cell)) return 0;
    if (compareFraction(a.cell.bounds[1], b.cell.bounds[0]) <= 0n) return -1;
    if (compareFraction(b.cell.bounds[1], a.cell.bounds[0]) <= 0n) return 1;
    if (!a.cell.isolation && !b.cell.isolation) throw new Error(precision);
    if (a.cell.isolation) a.cell = refineConicContact(a.cell);
    if (b.cell.isolation) b.cell = refineConicContact(b.cell);
  }
}

export function coincidentSplineSpanContacts(
  boundary: FiniteBoundary, patch: readonly ExactBezierPole[], clip: ContactClip = "trim",
): readonly CoincidentRoot[] {
  const constant = patch.every(pole => sameExactBezierPoint(patch[0], pole));
  const singleton = (pole: ExactBezierPole, n: bigint): ConicContactCell => ({
    bounds: [{ n, d: 1n }, { n, d: 1n }], patch: [pole], original: patch, polynomial: [],
  });
  const admits = (cell: ConicContactCell): ContactAdmission => {
    if ((clip === "start" || clip === "end") && boundary.kind === "line") return lineContactAdmission(boundary, cell, clip);
    const state = finiteContactAdmission(boundary, cell);
    return clip !== "exterior" || state === "unresolved" ? state : state === "inside" ? "outside" : "inside";
  };
  if (constant) {
    const point = singleton(patch[0], 0n);
    return admits(point) === "inside" ? [{ cell: point, side: "right" }] : [];
  }
  const forms = finiteSeparatorForms(boundary, clip);
  if (forms) {
    const first: CoincidentRoot = { cell: singleton(patch[0], 0n), side: "right" };
    const last: CoincidentRoot = { cell: singleton(patch.at(-1)!, 1n), side: "left" };
    const roots = forms.flatMap(form => {
      const hits = patchSupportContacts(patch, patch.map(form), (cell, start, end): CoincidentRoot =>
        ({ cell, side: start ? "right" : end ? "left" : "interior" }));
      return hits === "coincident" ? [] : hits;
    });
    roots.sort(compareCoincidentRoots);
    const inner = roots.filter((root, i) => root.side === "interior" && (i === 0 || compareCoincidentRoots(roots[i - 1], root) !== 0));
    const stations = [first, ...inner, last];
    for (let i = 1; i < stations.length; i++) {
      const left = stations[i - 1];
      const right = stations[i];
      let a: Fraction;
      let b: Fraction;
      for (;;) {
        a = left.cell.bounds[1]; b = right.cell.bounds[0];
        if (compareFraction(a, b) < 0n) break;
        if (!left.cell.isolation && !right.cell.isolation) throw new Error(precision);
        if (left.cell.isolation) left.cell = refineConicContact(left.cell);
        if (right.cell.isolation) right.cell = refineConicContact(right.cell);
      }
      // Endpoint separator signs are constant between successive certified roots.
      const middle = exactBezierPointAt(patch, a.n * b.d + b.n * a.d, 2n * a.d * b.d);
      const state = admits(singleton(middle, 0n));
      if (state === "inside") throw new Error(overlap);
      if (state === "unresolved") throw new Error(precision);
    }
    return stations.filter(station => resolveContact(station.cell, cell => {
      const state = admits(cell);
      return state === "inside" ? true : state === "outside" ? null : undefined;
    }).length !== 0);
  }
  const pending = [{ patch, depth: 0 }];
  let work = 0;
  while (pending.length) {
    const node = pending.pop()!;
    const cell: ConicContactCell = { bounds: [{ n: 0n, d: 1n }, { n: 1n, d: 1n }],
      patch: node.patch, original: node.patch, polynomial: [] };
    const state = admits(cell);
    if (state === "inside") throw new Error(overlap);
    if (state === "outside") continue;
    if (++work > 8192 || node.depth >= 1152) throw new Error(precision);
    const [left, right] = splitExactBezier(node.patch);
    pending.push({ patch: right, depth: node.depth + 1 }, { patch: left, depth: node.depth + 1 });
  }
  return [[patch[0], 0n, "right"] as const, [patch.at(-1)!, 1n, "left"] as const].flatMap(([pole, n, side]) => {
    const cell = singleton(pole, n);
    const state = admits(cell);
    if (state === "unresolved") throw new Error(precision);
    return state === "inside" ? [{ cell, side }] : [];
  });
}

function splineLineCuts(target: Line, spline: Spline, span: TargetSpan): readonly Cut[] {
  const { along, rest, length2 } = lineContactForms(target);
  const consume = (cell: ConicContactCell) => {
    const state = lineContactAdmission(target, cell, span);
    if (state === "outside") return null;
    if (state === "unresolved") return;
    const point = contactPoint(cell);
    if (!point) return;
    if (span === "trim") {
      if (contactLinearSign(cell, along) === 0) return { parameter: 0, point: target.start };
      if (contactLinearSign(cell, rest) === 0) return { parameter: 1, point: target.end };
    }
    const parameterAt = (pole: ExactBezierPole) => ({ numerator: along(pole), denominator: pole.w * length2 });
    const parameters = cell.patch.map(parameterAt).sort(compareParameters);
    const projected = along({ ...exact(point), w: 1n });
    const exactStation = contactLinearSign(cell, pole => along(pole) - projected * pole.w) === 0;
    const rootParameter = exactStation ? { numerator: projected, denominator: length2 } : parameterAt(contactMidpoint(cell));
    return { ...lineCut(target, rootParameter, point),
      lineOrder: { lower: exactStation ? rootParameter : parameters[0], upper: exactStation ? rootParameter : parameters.at(-1)!, source: cell } };
  };
  return splineSupportContacts(spline, target, ({ cell }) => consume(cell),
    (_span, patch) => coincidentSplineSpanContacts(target, patch, span)
      .flatMap(({ cell }) => resolveContact(cell, consume)));
}

function splineBulgeCuts(target: Bulged, spline: Spline, span: TargetSpan): readonly Cut[] {
  const circle = circleSupport(target);
  const frame = bulgeConicFrame(target, circle);
  const consume = (cell: ConicContactCell) => {
    const state = circularContactAdmission(target, circle, cell);
    if (span === "trim" ? state === "outside" : state === "inside") return null;
    if (state === "unresolved") return;
    const point = contactPoint(cell);
    const contact = point && conicContactFromOtherChart(frame, cell);
    if (point && contact) return { ...ellipseBulgeCut(target, circle, cell, span, point), contact };
  };
  return splineSupportContacts(spline, boundaryContactSupport(target), ({ cell }) => consume(cell),
    (_span, patch) => coincidentSplineSpanContacts(target, patch, span === "trim" ? "trim" : "exterior")
      .flatMap(({ cell }) => resolveContact(cell, consume)));
}

/** Nearest finite contact on a ray with a rational origin and exact direction. */
export function nearestRayContact(origin: ExactBezierPole, direction: Vector, inputs: readonly Shape[]): ConicContactCell | undefined {
  const line: LineSupport = { origin: polePoint(origin), direction };
  const original = [origin, { x: origin.x + direction.x, y: origin.y + direction.y, w: origin.w }];
  type Candidate = { cell: ConicContactCell; support?: EllipseContactSupport };
  const candidates: Candidate[] = [];
  const squared = dot(direction, direction);
  const along = (pole: ExactBezierPole) => dot(direction, {
    x: pole.x * origin.w - origin.x * pole.w, y: pole.y * origin.w - origin.y * pole.w,
  });
  const admit = (cell: ConicContactCell) => {
    const sign = contactLinearSign(cell, along);
    return sign === undefined ? undefined : sign > 0 ? { cell } : null;
  };
  for (const boundary of editingBoundaries(inputs)) {
    if (boundary.kind === "spline") {
      candidates.push(...splineSupportContacts<Candidate>(boundary, { kind: "exact-line", origin, direction }, ({ cell }) => admit(cell),
        (_span, patch) => {
          if (patch.every(pole => sameExactBezierPoint(patch[0], pole))) {
            const pole = patch[0];
            if (along(pole) <= 0n) return [];
            const at = { n: 0n, d: 1n };
            return [{ cell: { bounds: [at, at], patch: [pole], original: patch, polynomial: [] } }];
          }
          const values = patch.map(along);
          if (values.every(value => value <= 0n)) return [];
          if (values[0] > 0n || values.at(-1)! > 0n) throw new Error(overlap);
          // Numerator sign alone determines which side of the ray origin
          // is occupied, even when the positive weights vary along the span.
          const derivative = values.slice(1).map((value, i) => value - values[i]);
          patchSupportContacts(patch, derivative, cell => {
            const sign = contactLinearSign(cell, along);
            if (sign === undefined) return;
            if (sign > 0) throw new Error(overlap);
            return null;
          });
          return [];
        }));
      continue;
    }
    const support = boundaryContactSupport(boundary);
    const polynomial = contactPolynomial(support, original);
    let roots: readonly LineRoot[];
    if (polynomial.length === 2) {
      const [a, b] = polynomial;
      const slope = b - a;
      if (!slope) {
        if (!a && boundary.kind === "line" && [boundary.start, boundary.end].some(point =>
          dot(direction, subtract(multiply(exact(point), origin.w), { x: origin.x, y: origin.y })) > 0n)) {
          throw new Error(overlap);
        }
        continue;
      }
      const n = slope > 0n ? -a : a;
      roots = [{ low: n, high: n, denominator: absolute(slope) }];
    } else {
      const [a, b, c] = polynomial;
      roots = quadraticRoots(a - 2n * b + c, b - a, a);
    }
    for (const root of roots) {
      if (root.high <= 0n) continue;
      if (root.low < 0n) throw new Error(precision);
      const hit = rootHit(line, root);
      const [lo, hi] = [root.low, root.high].map(n => ({ n, d: root.denominator }));
      const pole = (point: ExactPoint): ExactBezierPole => ({ ...point.numerator, w: point.denominator });
      const patch = hit.lower === hit.upper ? [pole(hit.lower)] : [pole(hit.lower), pole(hit.upper)];
      const contact: ConicContactCell = { original, polynomial, bounds: [lo, hi], patch };
      const finite = finiteContactAdmission(boundary, contact);
      if (finite === "unresolved") throw new Error(precision);
      if (finite === "inside") candidates.push({ cell: contact, support });
    }
  }
  const parameter = (pole: ExactBezierPole): Fraction => ({ n: along(pole), d: pole.w * squared });
  const bounds = (candidate: Candidate): readonly [Fraction, Fraction] => {
    if (candidate.support) return candidate.cell.bounds;
    const ordered = candidate.cell.patch.map(parameter).sort((a, b) => Math.sign(Number(compareFraction(a, b))));
    return [ordered[0], ordered.at(-1)!];
  };
  const knownSame = (a: Candidate, b: Candidate) => {
    if (a.support && b.support) return sameContactRoot(a.cell, b.cell);
    if (!a.support && !b.support) return sameParameterizedContact(a.cell, b.cell);
    const ordinary = a.support ? a : b;
    const spline = a.support ? b : a;
    const [lo, hi] = ordinary.cell.bounds;
    const signAt = (t: Fraction) => contactLinearSign(spline.cell,
      pole => along(pole) * t.d - t.n * pole.w * squared);
    if (compareFraction(lo, hi) === 0n) return signAt(lo) === 0;
    const polynomial = contactPolynomial(ordinary.support!, spline.cell.original);
    return (polynomial.every(value => value === 0n) ||
      commonBernsteinRoot(spline.cell.polynomial, polynomial, ...spline.cell.bounds)) &&
      signAt(lo) === 1 && signAt(hi) === -1;
  };
  const compare = (a: Candidate, b: Candidate) => {
    for (;;) {
      const [lo, hi] = bounds(a);
      const [nextLo, nextHi] = bounds(b);
      if (compareFraction(hi, nextLo) < 0n) return -1;
      if (compareFraction(nextHi, lo) < 0n) return 1;
      if (compareFraction(lo, hi) === 0n && compareFraction(nextLo, nextHi) === 0n) return 0;
      if (knownSame(a, b)) return 0;
      if (!a.cell.isolation && !b.cell.isolation) throw new Error(precision);
      if (a.cell.isolation) a.cell = refineConicContact(a.cell);
      if (b.cell.isolation) b.cell = refineConicContact(b.cell);
    }
  };
  const first = candidates.reduce<Candidate | undefined>((best, candidate) =>
    !best || compare(candidate, best) < 0 ? candidate : best, undefined);
  return first ? resolveContact(first.cell, cell => contactPoint(cell) ? cell : undefined)[0] : undefined;
}

function bulgeConicFrame(target: Bulged, circle: CircleSupport): RationalConicFrame {
  const major = relativeRay(exactPoint(target.start), circle);
  return { center: circle.center, major, minor: { x: -major.y, y: major.x }, denominator: circle.denominator };
}

function conicBulgeCuts(target: Bulged, boundary: FiniteBoundary, span: TargetSpan): readonly Cut[] {
  const support = boundaryContactSupport(boundary);
  const circle = circleSupport(target);
  const frame = bulgeConicFrame(target, circle);
  const contacts = conicSupportContacts(frame, support, cell => {
    const finite = finiteContactAdmission(boundary, cell);
    const inside = circularContactAdmission(target, circle, cell);
    if (finite === "outside" || (span === "trim" ? inside === "outside" : inside === "inside")) return null;
    if (finite === "unresolved" || inside === "unresolved") return;
    const point = contactPoint(cell);
    if (!point) return;
    return { ...ellipseBulgeCut(target, circle, cell, span, point), contact: cell };
  });
  if (contacts === "coincident") {
    rejectCoincidentOverlap(target, boundary, span !== "trim");
    return [];
  }
  return contacts;
}

function lineStationOrder(edge: Line, first: Cut, second: Cut): number {
  const { along, length2 } = lineContactForms(edge);
  const sideAt = (cell: ConicContactCell, boundary: EdgeParameter): ContactSide => {
    const { numerator, denominator } = typeof boundary === "number"
      ? { numerator: lattice(boundary), denominator: unit } : boundary;
    return contactLinearSign(cell, pole => along(pole) * denominator - numerator * length2 * pole.w);
  };
  const a = first.lineOrder ?? { lower: first.parameter, upper: first.parameter };
  const b = second.lineOrder ?? { lower: second.parameter, upper: second.parameter };
  if (compareParameters(a.upper, b.lower) < 0) return -1;
  if (compareParameters(b.upper, a.lower) < 0) return 1;
  const aExact = compareParameters(a.lower, a.upper) === 0;
  const bExact = compareParameters(b.lower, b.upper) === 0;
  if (aExact && bExact) return compareParameters(a.lower, b.lower);
  if (a.source && b.source && sameParameterizedContact(a.source, b.source)) return 0;
  const agree = (source: NonNullable<Cut["lineOrder"]>, other: NonNullable<Cut["lineOrder"]>, exact: boolean) => {
    if (!source.source) return false;
    if (exact) return sideAt(source.source, other.lower) === 0;
    if (!other.support) return false;
    const polynomial = contactPolynomial(other.support, source.source.original);
    return (polynomial.every(value => value === 0n) ||
      commonBernsteinRoot(source.source.polynomial, polynomial, ...source.source.bounds)) &&
      sideAt(source.source, other.lower) === 1 && sideAt(source.source, other.upper) === -1;
  };
  if (agree(a, b, bExact) || agree(b, a, aExact)) return 0;
  // Exact target-station bounds may meet at a shared enclosure edge without
  // sharing an interior root. Ordering by a rounded contact would merge it.
  if (compareParameters(a.upper, b.lower) === 0 && !aExact && !bExact) return -1;
  if (compareParameters(b.upper, a.lower) === 0 && !aExact && !bExact) return 1;
  throw new Error(precision);
}

export function segmentBoundaryCuts(target: PolylineSegment, boundaries: readonly EditingBoundary[], span: TargetSpan): readonly Cut[] {
  if (target.kind === "line" && boundaries.some(boundary => boundary.kind === "spline")) {
    const cuts = boundaries.flatMap(boundary => segmentCuts(target, boundary, span));
    cuts.sort((a, b) => lineStationOrder(target, a, b));
    return cuts.filter((cut, i) => i === 0 || lineStationOrder(target, cuts[i - 1], cut) !== 0);
  }
  if (target.kind !== "arc" || !boundaries.some(boundary => boundary.kind === "ellipse" || boundary.kind === "spline")) {
    return boundaries.flatMap(boundary => segmentCuts(target, boundary, span));
  }
  const cuts = boundaries.flatMap(boundary => boundary.kind === "spline"
    ? splineBulgeCuts(target, boundary, span) : conicBulgeCuts(target, boundary, span));
  cuts.sort((a, b) => span === "trim" ? compareParameters(a.parameter, b.parameter) : compareExtensionCuts(a, b, span));
  const result: Cut[] = [];
  for (const cut of cuts) {
    const prior = result.at(-1);
    if (prior?.contact && cut.contact && compareConicContactOrder(prior.contact, cut.contact) === 0) continue;
    if (prior && (samePoint(prior.point, cut.point) || compareParameters(prior.parameter, cut.parameter) === 0)) {
      throw new Error(precision);
    }
    result.push(cut);
  }
  return result;
}

export function segmentCuts(target: PolylineSegment, boundary: EditingBoundary, span: TargetSpan): readonly Cut[] {
  if (boundary.kind === "spline") return target.kind === "line"
    ? splineLineCuts(target, boundary, span) : splineBulgeCuts(target, boundary, span);
  if (boundary.kind === "ellipse") return target.kind === "line"
    ? ellipseLineCuts(target, boundary, span) : conicBulgeCuts(target, boundary, span);
  if (target.kind === "line") {
    if (boundary.kind === "line") return lineLineCuts(target, boundary, span);
    const line = lineSupport(target);
    const circle = circleSupport(boundary);
    return circleRoots(line, circle).filter(root => admitsRoot(root, span)).flatMap(root => {
      const hit = rootHit(line, root);
      if (!enclosedAdmission(hit, point => curvedParameter(boundary, circle, point) !== undefined)) return [];
      const cut = lineCut(target, rootParameter(root), roundedHit(hit));
      return [{
        ...cut, lineOrder: {
          lower: { numerator: root.low, denominator: root.denominator },
          upper: { numerator: root.high, denominator: root.denominator },
          support: boundaryContactSupport(boundary),
        },
      }];
    });
  }
  const circle = circleSupport(target);
  if (boundary.kind === "line") {
    const direction = exactDelta(boundary.end, boundary.start);
    const normal = { x: -direction.y, y: direction.x };
    const line = equationLine(normal, dot(normal, exact(boundary.start)));
    return circleRoots(line, circle).flatMap(root => {
      const hit = rootHit(line, root);
      return enclosedAdmission(hit, point => admitsLinePoint(boundary, point)) ? arcCut(target, circle, hit, span) : [];
    });
  }
  const other = circleSupport(boundary);
  const axis = radicalAxis(circle, other);
  if (axis === undefined) return [];
  if (axis === null) return coincidentCuts(target, boundary, circle, other, span);
  return circleRoots(axis, circle).flatMap(root => {
    const hit = rootHit(axis, root);
    return enclosedAdmission(hit, point => curvedParameter(boundary, other, point) !== undefined) ? arcCut(target, circle, hit, span) : [];
  });
}


/** Signed radial side of the original bulge circle, before binary64 center rounding. */
export function bulgedCircleSide(edge: Bulged, point: Point): -1 | 0 | 1 {
  const support = circleSupport(edge);
  const delta = relativeRay(exactPoint(point), support);
  const squared = dot(delta, delta);
  return squared < support.squaredRadius ? -1 : squared > support.squaredRadius ? 1 : 0;
}

export function bulgedSupportDistance(edge: Bulged, point: Point, scale: bigint): readonly [bigint, bigint] {
  const circle = circleSupport(edge);
  const ray = relativeRay(exactPoint(point), circle);
  const denominator = circle.denominator ** 2n;
  const [pointLower, pointUpper] = encloseLatticeLength(dot(ray, ray), denominator, scale);
  const [radiusLower, radiusUpper] = encloseLatticeLength(circle.squaredRadius, denominator, scale);
  return [pointLower - radiusUpper, pointUpper - radiusLower];
}

export function bulgedOffsetCollapses(edge: Bulged, signedDistance: number): boolean {
  if (Math.sign(edge.bulge) !== Math.sign(signedDistance)) return false;
  const support = circleSupport(edge);
  const distance = lattice(Math.abs(signedDistance)) * support.denominator;
  return support.squaredRadius <= distance * distance;
}

type ContactSpan = TargetSpan | "line-all";
export type ContactStation = Readonly<{
  parameter: EdgeParameter;
  lower?: EdgeParameter;
  upper?: EdgeParameter;
  angle?: AngularOrder;
}>;
type SegmentContact = Readonly<{ point: Point; first: ContactStation; second: ContactStation; tangent: boolean }>;
type ContactCandidate = RootHit & Readonly<{ tangent: boolean }>;

function supports(first: PolylineSegment, second: ProjectableEdge, ideal: ContactSupports): readonly ContactCandidate[] | "coincident" {
  if (first.kind === "line" && second.kind === "line") {
    const result = lineLineSupport(first, second);
    if (result.kind === "parallel") return result.coincident ? "coincident" : [];
    return [{ point: result.point, lower: result.point, upper: result.point, tangent: false }];
  }
  if (first.kind === "line" || second.kind === "line") {
    const [linear, curved] = first.kind === "line" ? [first, second as Curved] : [second as Line, first];
    const line = lineSupport(linear);
    const roots = circleRoots(line, circleSupport(curved, first.kind === "line" ? ideal.second : ideal.first));
    return roots.map(root => ({ ...rootHit(line, root), tangent: roots.length === 1 }));
  }
  const a = circleSupport(first, ideal.first);
  const b = circleSupport(second, ideal.second);
  const axis = radicalAxis(a, b);
  if (axis === null) return "coincident";
  if (!axis) return [];
  const roots = circleRoots(axis, a);
  return roots.map(root => ({ ...rootHit(axis, root), tangent: roots.length === 1 }));
}

function contactParameter(edge: PolylineSegment, hit: ExactPoint, span: ContactSpan, ideal?: OffsetRoundSupport): EdgeParameter | undefined {
  if (edge.kind === "line") {
    const direction = exactDelta(edge.end, edge.start);
    const arm = subtract(hit.numerator, multiply(exact(edge.start), hit.denominator));
    const numerator = dot(direction, arm);
    const denominator = dot(direction, direction) * hit.denominator;
    const parameter = numerator === 0n ? 0 : numerator === denominator ? 1 : { numerator, denominator };
    const endpointTouch = (span === "start" && parameter === 0) || (span === "end" && parameter === 1);
    return span === "line-all" || endpointTouch || lineContains(parameter, span) ? parameter : undefined;
  }
  const circle = circleSupport(edge, ideal);
  if (span === "line-all") throw new Error("An unbounded straight support is required.");
  if (span === "trim") return curvedParameter(edge, circle, hit, ideal);
  if (!outsideBulgedSpan(edge, circle, hit)) {
    if (span === "start" && atVertex(hit, edge.start)) return 0;
    if (span === "end" && atVertex(hit, edge.end)) return 1;
    return;
  }
  const { radial, first, last, sign } = bulgedRays(edge, circle, hit);
  const advance = rayAngle(orientedRay(span === "start" ? first : last, radial, span === "start" ? -sign : sign));
  const increment = lattice(advance);
  const sweep = lattice(4 * Math.atan(Math.abs(edge.bulge)));
  if (increment === 0n) throw new Error(precision);
  return { numerator: span === "start" ? -increment : sweep + increment, denominator: sweep };
}

function contactStation(edge: PolylineSegment, hit: RootHit, span: ContactSpan, ideal?: OffsetRoundSupport): ContactStation {
  const parameter = contactParameter(edge, hit.point, span, ideal)!;
  if (edge.kind === "line") {
    const first = contactParameter(edge, hit.lower, span)!;
    const last = contactParameter(edge, hit.upper, span)!;
    return compareParameters(first, last) <= 0 ? { parameter, lower: first, upper: last }
      : { parameter, lower: last, upper: first };
  }
  const circle = circleSupport(edge, ideal);
  if (ideal && (parameter === 0 || parameter === 1)) {
    const first = orientedRay(ideal.first, parameter === 0 ? ideal.first : ideal.last, edge.bulge < 0 ? -1n : 1n);
    return { parameter, angle: { ray: first, lower: first, upper: first } };
  }
  const ray = (point: ExactPoint) => {
    const { radial, first, last, sign } = bulgedRays(edge, circle, point, ideal);
    return orientedRay(span === "end" ? last : first, radial, span === "start" ? -sign : sign);
  };
  const a = ray(hit.lower);
  const b = ray(hit.upper);
  const [lower, upper] = compareRays(a, b) <= 0 ? [a, b] : [b, a];
  return { parameter, angle: { ray: ray(hit.point), lower, upper } };
}

export function compareContactStations(a: ContactStation, b: ContactStation): number {
  return a.angle && b.angle ? compareRays(a.angle.ray, b.angle.ray) : compareParameters(a.parameter, b.parameter);
}

export function checkContactOrder(a: ContactStation, b: ContactStation): void {
  if (a.angle && b.angle) {
    if (compareRays(a.angle.upper, b.angle.lower) > 0) throw new Error(precision);
  } else if (compareParameters(a.upper ?? a.parameter, b.lower ?? b.parameter) > 0) throw new Error(precision);
}

/** Exact support contacts retain both source stations and their ordering enclosures. */
export function segmentContacts(first: PolylineSegment, second: PolylineSegment, firstSpan: ContactSpan, secondSpan: ContactSpan, ideal: ContactSupports = {}):
  Readonly<{ kind: "coincident" }> | Readonly<{ kind: "points"; contacts: readonly SegmentContact[] }> {
  const candidates = supports(first, second, ideal);
  if (candidates === "coincident") return { kind: "coincident" };
  const contacts = candidates.flatMap(hit => {
    if (!enclosedAdmission(hit, point => contactParameter(first, point, firstSpan, ideal.first) !== undefined &&
        contactParameter(second, point, secondSpan, ideal.second) !== undefined)) return [];
    return [{
      point: roundedHit(hit), first: contactStation(first, hit, firstSpan, ideal.first),
      second: contactStation(second, hit, secondSpan, ideal.second), tangent: hit.tangent,
    }];
  });
  return { kind: "points", contacts };
}

export function segmentDistanceCircleContacts(target: PolylineSegment, center: Point, radius: number, ideal?: OffsetRoundSupport):
  readonly Readonly<{ point: Point; station: ContactStation }>[] {
  const candidates = supports(target, { kind: "round", arc: { kind: "arc", center, radius, startAngle: 0, sweepAngle: 360 } }, { first: ideal });
  if (candidates === "coincident") return [];
  return candidates.flatMap(hit => enclosedAdmission(hit, point => contactParameter(target, point, "trim", ideal) !== undefined)
    ? [{ point: roundedHit(hit), station: contactStation(target, hit, "trim", ideal) }] : []);
}

export function coincidentContactStation(edge: PolylineSegment, point: Point, ideal?: OffsetRoundSupport): ContactStation | undefined {
  const exactHit = exactPoint(point);
  const hit = {point:exactHit, lower:exactHit, upper:exactHit};
  return contactParameter(edge, exactHit, "trim", ideal) === undefined ? undefined : contactStation(edge, hit, "trim", ideal);
}

/** Whether a point is strictly closer than a supplied distance in lattice units. */
export function segmentDistanceBelow(edge: PolylineSegment, point: Point, distance: bigint): boolean {
  if (distance <= 0n) return false;
  const endDistance = (endpoint: Point) => {
    const gap = exactDelta(point, endpoint);
    return dot(gap, gap) < distance * distance;
  };
  if (edge.kind === "line") {
    const direction = exactDelta(edge.end, edge.start);
    const offset = exactDelta(point, edge.start);
    const length = dot(direction, direction);
    const station = dot(direction, offset);
    if (station <= 0n) return endDistance(edge.start);
    if (station >= length) return endDistance(edge.end);
    return cross(direction, offset) ** 2n < distance * distance * length;
  }
  const circle = circleSupport(edge);
  const hit = exactPoint(point);
  const { radial, inside } = bulgedRays(edge, circle, hit);
  if (!inside) return endDistance(edge.start) || endDistance(edge.end);
  const pointSquared = dot(radial, radial);
  const boundSquared = (distance * circle.denominator) ** 2n;
  // |sqrt(pointSquared) - sqrt(radiusSquared)| < distance, without rounding
  // either radius or the distance to the supporting circle.
  const sum = pointSquared + circle.squaredRadius - boundSquared;
  return sum < 0n || sum * sum < 4n * pointSquared * circle.squaredRadius;
}

/** Positive angular span of two ordered finite contacts, without subtracting rounded atan2 stations. */
export function contactAngularSpan(first: ContactStation, last: ContactStation): number | undefined {
  if (!first.angle || !last.angle) return;
  return rayAngle(orientedRay(first.angle.ray, last.angle.ray, 1n));
}
