import { encloseLatticeLength, exactDelta, lattice, roundLatticeRatio } from "./analytic.ts";
import { includesArcAngle } from "./angles.ts";
import type { Point, Shape } from "./cad.ts";
import { pointAtEdge, type EdgeParameter, type ProjectableEdge } from "./curve-projection.ts";
import { arcEndpoints, direction, samePoint } from "./geometry.ts";
import { compareParameters, compareStations, nearestStation, pathEndpoint, pathStation, slicePolyline, type Station } from "./path-slice.ts";
import { polylineSegments, type Polyline, type PolylineSegment } from "./polyline.ts";

type Vector = ReturnType<typeof exactDelta>;
type Line = Extract<PolylineSegment, { kind: "line" }>;
type Curved = Exclude<ProjectableEdge, Line>;
type CircleSupport = Readonly<{ center: Vector; denominator: bigint; squaredRadius: bigint }>;
type ExactPoint = Readonly<{ numerator: Vector; denominator: bigint }>;
type LineSupport = Readonly<{ origin: ExactPoint; direction: Vector }>;
type Cut = Readonly<{ parameter: EdgeParameter; point: Point }>;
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
const precision = "Trim cannot resolve these intersections at available coordinate precision. Move the geometry nearer the origin or choose a different boundary.";
const overlap = "Coincident boundaries overlap the target and cannot define an isolated cut.";

const absolute = (value: bigint) => value < 0n ? -value : value;
function gcd(a: bigint, b: bigint): bigint {
  a = absolute(a);
  b = absolute(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function circleSupport(edge: Curved): CircleSupport {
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

function finiteBoundaries(inputs: readonly Shape[]): ProjectableEdge[] {
  if (!inputs.length) throw new Error("Select at least one other visible boundary.");
  return inputs.flatMap((shape): readonly ProjectableEdge[] => {
    if (shape.kind === "line") return [shape];
    if (shape.kind === "arc") return [{ kind: "round", arc: shape }];
    if (shape.kind === "circle") {
      return [{ kind: "round", arc: { ...shape, kind: "arc", startAngle: 0, sweepAngle: 360 } }];
    }
    if (shape.kind === "polyline") return polylineSegments(shape);
    throw new Error("Use lines, arcs, circles or polylines as boundaries.");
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
  let a = dot(direction, direction);
  let b = dot(direction, fromCenter);
  let c = dot(fromCenter, fromCenter) - circle.squaredRadius * line.origin.denominator ** 2n;
  // Identical support circles can be encoded at different lattice scales.
  // Their restriction to this line must own the same algebraic station.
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

function finiteRoot(root: LineRoot): boolean {
  if (root.high < 0n || root.low > root.denominator) return false;
  if (root.low < 0n || root.high > root.denominator) throw new Error(precision);
  return true;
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

function lineCut(target: Line, parameter: EdgeParameter, point: Point): Cut {
  if ((compareParameters(parameter, 0) !== 0 && samePoint(point, target.start)) ||
      (compareParameters(parameter, 1) !== 0 && samePoint(point, target.end))) throw new Error(precision);
  return { parameter, point };
}

function lineLineCuts(target: Line, boundary: Line): Cut[] {
  const line = lineSupport(target);
  const other = exactDelta(boundary.end, boundary.start);
  const arm = exactDelta(boundary.start, target.start);
  let denominator = cross(line.direction, other);
  if (denominator === 0n) {
    if (cross(line.direction, arm) !== 0n) return [];
    denominator = dot(line.direction, line.direction);
    const first = dot(line.direction, arm);
    const last = first + dot(line.direction, other);
    const low = first < last ? first : last;
    const high = first > last ? first : last;
    const start = low < 0n ? 0n : low;
    const end = high > denominator ? denominator : high;
    if (start < end) throw new Error(overlap);
    if (start === end) return [start === 0n ? { parameter: 0, point: target.start } : { parameter: 1, point: target.end }];
    return [];
  }
  let first = cross(arm, other);
  let second = cross(arm, line.direction);
  if (denominator < 0n) { denominator = -denominator; first = -first; second = -second; }
  if (first < 0n || first > denominator || second < 0n || second > denominator) return [];
  const parameter = first === 0n ? 0 : first === denominator ? 1 : { numerator: first, denominator };
  return [lineCut(target, parameter, rounded(linePoint(line, first, denominator)))];
}

function relativeRay(point: ExactPoint, circle: CircleSupport): Vector {
  return subtract(multiply(point.numerator, circle.denominator), multiply(circle.center, point.denominator));
}

function relativeAngle(a: Vector, b: Vector, sign: bigint): number {
  const x = dot(a, b);
  const y = cross(a, b) * sign;
  const magnitude = absolute(x) > absolute(y) ? absolute(x) : absolute(y);
  const turn = Math.atan2(roundLatticeRatio(y * unit, magnitude), roundLatticeRatio(x * unit, magnitude));
  return turn < 0 ? turn + 2 * Math.PI : turn;
}

function curvedParameter(edge: Curved, support: CircleSupport, point: ExactPoint): number | undefined {
  if (edge.kind === "round") {
    const p = rounded(point);
    if (edge.arc.sweepAngle === 360 || includesArcAngle(edge.arc, direction(edge.arc.center, p))) return .5;
    const [start, end] = arcEndpoints(edge.arc);
    return samePoint(start, p) || samePoint(end, p) ? .5 : undefined;
  }
  const coincides = (vertex: Point) => {
    const delta = subtract(point.numerator, multiply(exact(vertex), point.denominator));
    return delta.x === 0n && delta.y === 0n;
  };
  if (coincides(edge.start)) return 0;
  if (coincides(edge.end)) return 1;
  const radial = relativeRay(point, support);
  const first = relativeRay(exactPoint(edge.start), support);
  const last = relativeRay(exactPoint(edge.end), support);
  const sign = edge.bulge < 0 ? -1n : 1n;
  const afterStart = cross(first, radial) * sign >= 0n;
  const beforeEnd = cross(radial, last) * sign >= 0n;
  if (Math.abs(edge.bulge) > 1 ? !afterStart && !beforeEnd : !afterStart || !beforeEnd) return;
  const parameter = relativeAngle(first, radial, sign) / (4 * Math.atan(Math.abs(edge.bulge)));
  if (!(parameter > 0 && parameter < 1)) throw new Error(precision);
  return parameter;
}

function arcCut(target: Extract<PolylineSegment, { kind: "arc" }>, support: CircleSupport, hit: RootHit): Cut[] {
  if (!enclosedAdmission(hit, point => curvedParameter(target, support, point) !== undefined)) return [];
  const parameter = curvedParameter(target, support, hit.point)!;
  const point = roundedHit(hit);
  if ((parameter !== 0 && samePoint(point, target.start)) || (parameter !== 1 && samePoint(point, target.end))) throw new Error(precision);
  return [{ parameter, point }];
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

function coincidentCuts(target: Extract<PolylineSegment, {kind:"arc"}>, boundary: Curved, a: CircleSupport, b: CircleSupport): Cut[] {
  if (boundary.kind === "round" && boundary.arc.sweepAngle === 360) throw new Error(overlap);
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

function segmentCuts(target: PolylineSegment, boundary: ProjectableEdge): Cut[] {
  if (target.kind === "line") {
    if (boundary.kind === "line") return lineLineCuts(target, boundary);
    const line = lineSupport(target);
    const circle = circleSupport(boundary);
    return circleRoots(line, circle).filter(finiteRoot).flatMap(root => {
      const hit = rootHit(line, root);
      return enclosedAdmission(hit, point => curvedParameter(boundary, circle, point) !== undefined)
        ? [lineCut(target, rootParameter(root), roundedHit(hit))] : [];
    });
  }
  const circle = circleSupport(target);
  if (boundary.kind === "line") {
    const direction = exactDelta(boundary.end, boundary.start);
    const normal = { x: -direction.y, y: direction.x };
    const line = equationLine(normal, dot(normal, exact(boundary.start)));
    return circleRoots(line, circle).flatMap(root => {
      const hit = rootHit(line, root);
      return enclosedAdmission(hit, point => admitsLinePoint(boundary, point)) ? arcCut(target, circle, hit) : [];
    });
  }
  const other = circleSupport(boundary);
  const axis = radicalAxis(circle, other);
  if (axis === undefined) return [];
  if (axis === null) return coincidentCuts(target, boundary, circle, other);
  return circleRoots(axis, circle).flatMap(root => {
    const hit = rootHit(axis, root);
    return enclosedAdmission(hit, point => curvedParameter(boundary, other, point) !== undefined) ? arcCut(target, circle, hit) : [];
  });
}

function isPickedCut(edges: readonly PolylineSegment[], pick: Point, picked: Station, cut: Station): boolean {
  if (compareStations(cut, picked) === 0) return true;
  if (cut.index !== picked.index) return false;
  if (samePoint(cut.point, picked.point) || samePoint(cut.point, pick)) return true;
  const edge = edges[cut.index];
  if (edge?.kind !== "arc" || cut.parameter === 0) return false;
  // The pick and intersection use different numerical producers. A pick
  // on the actual cut ray must not choose a side due to their atan2 rounding.
  const circle = circleSupport(edge);
  const ray = relativeRay(exactPoint(cut.point), circle);
  const fromPick = relativeRay(exactPoint(pick), circle);
  return cross(ray, fromPick) === 0n && dot(ray, fromPick) > 0n;
}

export function trimPolyline(target: Polyline, inputs: readonly Shape[], pick: Point): readonly Polyline[] {
  const edges = polylineSegments(target);
  const path = { edges, closed: target.closed };
  const picked = nearestStation(path, pick, "Trim");
  const boundaries = finiteBoundaries(inputs);
  const first = pathEndpoint(path, false);
  const last = pathEndpoint(path, true);
  const ordered = edges.flatMap((edge, index) => boundaries.flatMap(boundary =>
    segmentCuts(edge, boundary).map(cut => pathStation(path, index, cut.parameter, cut.point)),
  )).sort(compareStations);
  const cuts: Station[] = [];
  for (const cut of ordered) {
    if (!path.closed && (compareStations(cut, first) === 0 || compareStations(cut, last) === 0)) continue;
    const prior = cuts.at(-1);
    if (prior && compareStations(prior, cut) === 0) {
      if (!samePoint(prior.point, cut.point)) throw new Error(precision);
      continue;
    }
    if (prior && prior.index === cut.index && samePoint(prior.point, cut.point)) throw new Error(precision);
    cuts.push(cut);
  }
  if (path.closed && cuts.length < 2) throw new Error("Trimming a closed polyline requires at least two distinct cutting intersections.");
  if (!cuts.length) throw new Error("The boundaries do not cut the interior of the target.");
  if (cuts.some(cut => isPickedCut(edges, pick, picked, cut))) {
    throw new Error("The pick is on a cutting boundary. Pick inside the interval to remove.");
  }
  const next = cuts.findIndex(cut => compareStations(cut, picked) > 0);
  const slice = (from: Station, to: Station) => slicePolyline(target, edges, from, to, "Trim");
  if (path.closed) {
    const after = next < 0 ? cuts[0] : cuts[next];
    const before = next < 1 ? cuts.at(-1)! : cuts[next - 1];
    return [slice(after, compareStations(after, before) < 0 ? before : { ...before, index: before.index + edges.length })];
  }
  const parts: Polyline[] = [];
  if (next !== 0) parts.push(slice(first, next < 0 ? cuts.at(-1)! : cuts[next - 1]));
  if (next >= 0) parts.push(slice(cuts[next], last));
  return parts;
}
