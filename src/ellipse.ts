import { difference, finite, lattice, roundLatticeRatio } from "./analytic.ts";
import { normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";

export const fullTurn = 2 * Math.PI;
export const minimumEllipseRatio = 1e-6;
export type Ellipse = Readonly<{
  kind: "ellipse"; center: Point; majorAxis: Point; ratio: number; startParameter: number; sweepParameter: number;
}>;

export function normalizeEllipseParameter(value: number): number {
  const remainder = value % fullTurn;
  const parameter = remainder < 0 ? fullTurn + remainder : remainder;
  return parameter === 0 || parameter === fullTurn ? 0 : parameter;
}

function components(value: number): Point {
  const angle = normalizeEllipseParameter(value);
  switch (angle) {
    case 0: return { x: 1, y: 0 };
    case Math.PI / 2: return { x: 0, y: 1 };
    case Math.PI: return { x: -1, y: 0 };
    case Math.PI * 1.5: return { x: 0, y: -1 };
    default: return { x: Math.cos(angle), y: Math.sin(angle) };
  }
}

export const isFullEllipse = (ellipse: Ellipse): boolean => ellipse.sweepParameter === fullTurn;
export const ellipseMinorAxis = (ellipse: Ellipse): Point => ({
  x: -ellipse.majorAxis.y * ellipse.ratio, y: ellipse.majorAxis.x * ellipse.ratio,
});

function relativePoint(ellipse: Ellipse, parameter: number, derivative = false): Point {
  const { x: cos, y: sin } = components(parameter);
  const major = ellipse.majorAxis;
  const minor = ellipseMinorAxis(ellipse);
  const a = derivative ? -sin : cos;
  const b = derivative ? cos : sin;
  return { x: major.x * a + minor.x * b, y: major.y * a + minor.y * b };
}

const parameterUnit = lattice(1);
const parameterTurn = lattice(fullTurn);

const normalizedPhase = (phase: bigint) => (phase % parameterTurn + parameterTurn) % parameterTurn;

function parameterFromPhase(phase: bigint): number {
  const angle = roundLatticeRatio(normalizedPhase(phase), 1n);
  return angle === fullTurn ? 0 : angle;
}

function ellipseEndPhase(ellipse: Ellipse): bigint {
  return lattice(ellipse.startParameter) + lattice(ellipse.sweepParameter);
}

export function ellipseEndParameter(ellipse: Ellipse): number {
  return parameterFromPhase(ellipseEndPhase(ellipse));
}

export function reflectedEllipseStart(ellipse: Ellipse): number {
  return parameterFromPhase(-ellipseEndPhase(ellipse));
}

export function ellipseParameterDifference(end: number, start: number): number {
  return parameterFromPhase(lattice(end) - lattice(start));
}

function parameterAt(ellipse: Ellipse, fraction: number): number {
  if (fraction === 1) return ellipseEndParameter(ellipse);
  const approximate = ellipse.startParameter + ellipse.sweepParameter * fraction;
  if (approximate < fullTurn) return approximate;
  // Normalize in the exact source frame before rounding the small residual.
  const phase = (lattice(ellipse.startParameter) * parameterUnit + lattice(ellipse.sweepParameter) * lattice(fraction)) %
    (parameterTurn * parameterUnit);
  return roundLatticeRatio(phase, parameterUnit);
}

export function ellipseRelativePointAt(ellipse: Ellipse, fraction: number): Point {
  return relativePoint(ellipse, parameterAt(ellipse, fraction));
}

export function ellipsePointAtParameter(ellipse: Ellipse, parameter: number): Point {
  const relative = relativePoint(ellipse, parameter);
  return { x: ellipse.center.x + relative.x, y: ellipse.center.y + relative.y };
}

export function ellipsePointAt(ellipse: Ellipse, fraction: number): Point {
  return ellipsePointAtParameter(ellipse, parameterAt(ellipse, fraction));
}

export function ellipseParameterFraction(ellipse: Ellipse, parameter: number): number {
  const phase = normalizedPhase(lattice(parameter) - lattice(ellipse.startParameter));
  return roundLatticeRatio(phase * parameterUnit, lattice(ellipse.sweepParameter));
}

type Axis = "x" | "y";
const axes = ["x", "y"] as const;

function coordinateFrame(ellipse: Ellipse, axis: Axis) {
  const major = ellipse.majorAxis;
  const minor = ellipseMinorAxis(ellipse);
  const amplitude = Math.hypot(major[axis], minor[axis]);
  const other = axis === "x" ? "y" : "x";
  const parallel = { x: major[axis] / amplitude, y: minor[axis] / amplitude };
  const center = ellipse.center[axis];
  return {
    amplitude, parallel, center, minimum: center - amplitude, maximum: center + amplitude,
    point(fixed: number, cos: number, sin: number): Point {
      const ordinate = ellipse.center[other] + (major[other] * cos + minor[other] * sin);
      return axis === "x" ? { x: fixed, y: ordinate } : { x: ordinate, y: fixed };
    },
  };
}

export function ellipseAxisIntersections(ellipse: Ellipse, axis: Axis, boundary: number): readonly Point[] {
  const { amplitude, parallel, center, minimum, maximum, point } = coordinateFrame(ellipse, axis);
  if (boundary < minimum || boundary > maximum) return [];
  const along = boundary === minimum ? -1 : boundary === maximum ? 1 : (boundary - center) / amplitude;
  const across = Math.sqrt((1 - along) * (1 + along));
  const hits: Point[] = [];
  for (const side of across === 0 ? [0] : [-across, across]) {
    const cos = parallel.x * along - parallel.y * side;
    const sin = parallel.y * along + parallel.x * side;
    if (ellipseParameterFraction(ellipse, Math.atan2(sin, cos)) <= 1) hits.push(point(boundary, cos, sin));
  }
  return hits;
}

export function ellipseExtentPoints(ellipse: Ellipse): readonly Point[] {
  if (isFullEllipse(ellipse)) {
    const x = coordinateFrame(ellipse, "x");
    const y = coordinateFrame(ellipse, "y");
    return [{ x: x.minimum, y: y.minimum }, { x: x.maximum, y: y.maximum }];
  }
  return [ellipsePointAt(ellipse, 0), ellipsePointAt(ellipse, 1), ...axes.flatMap(axis => {
    const { minimum, maximum } = coordinateFrame(ellipse, axis);
    return [...ellipseAxisIntersections(ellipse, axis, minimum), ...ellipseAxisIntersections(ellipse, axis, maximum)];
  })];
}

export function ellipseQuadrants(ellipse: Ellipse): readonly Point[] {
  return [0, Math.PI / 2, Math.PI, Math.PI * 1.5]
    .filter(parameter => ellipseParameterFraction(ellipse, parameter) <= 1)
    .map(parameter => ellipsePointAtParameter(ellipse, parameter));
}

function checkRepresentedVector(start: Point, end: Point, expected: Point, error: string): void {
  const length = finite(Math.hypot(expected.x, expected.y));
  const actual = difference(end, start);
  if (!(length > 0) || Math.hypot(actual.x / length - expected.x / length,
    actual.y / length - expected.y / length) > Math.sqrt(Number.EPSILON)) {
    throw new Error(error);
  }
}

export function validateEllipse(ellipse: Ellipse): void {
  const { ratio, majorAxis, startParameter, sweepParameter, center } = ellipse;
  if (ratio < minimumEllipseRatio || ratio > 1) throw new Error("Ellipse ratio must be between 0.000001 and 1.");
  if (!(Math.hypot(majorAxis.x, majorAxis.y) > 0)) throw new Error("Ellipse major axis must be nonzero.");
  finite(Math.hypot(majorAxis.x, majorAxis.y));
  if (startParameter < 0 || startParameter >= fullTurn || !(sweepParameter > 0 && sweepParameter <= fullTurn) ||
      (sweepParameter === fullTurn && startParameter !== 0)) {
    throw new Error("Invalid ellipse parameter interval. A full ellipse starts at zero and sweeps 2π radians.");
  }
  for (const vector of [majorAxis, ellipseMinorAxis(ellipse)]) {
    for (const sign of [-1, 1]) {
      const expected = { x: sign * vector.x, y: sign * vector.y };
      const endpoint = { x: finite(center.x + expected.x), y: finite(center.y + expected.y) };
      checkRepresentedVector(center, endpoint, expected,
        "Ellipse axes cannot be represented at these coordinates. Move the center nearer the origin or choose representable axes.");
    }
  }
  for (const p of ellipseExtentPoints({ ...ellipse, startParameter: 0, sweepParameter: fullTurn })) {
    finite(p.x);
    finite(p.y);
  }
  if (!isFullEllipse(ellipse)) {
    const [start, middle, end] = [0, 0.5, 1].map(fraction => ellipsePointAt(ellipse, fraction));
    const verifyChord = (a: Point, b: Point, low: number, high: number) => {
      // The midpoint derivative times 2 sin(half sweep) gives the chord
      // without subtracting nearby cosines, sines or world coordinates.
      const tangent = relativePoint(ellipse, parameterAt(ellipse, (low + high) / 2), true);
      const factor = 2 * Math.sin(sweepParameter * ((high - low) / 2));
      checkRepresentedVector(a, b, { x: tangent.x * factor, y: tangent.y * factor },
        "Elliptical arc cannot retain its chord at these coordinates. Move it nearer the origin or choose a wider parameter sweep.");
    };
    verifyChord(start, end, 0, 1);
    verifyChord(start, middle, 0, 0.5);
    verifyChord(middle, end, 0.5, 1);
  }
}

export function ellipseFromAxis(
  center: Point, majorEndpoint: Point, minorRadius: number, parameters?: Readonly<{ startDegrees: number; endDegrees: number }>,
): Ellipse {
  const majorAxis = difference(majorEndpoint, center);
  const majorRadius = finite(Math.hypot(majorAxis.x, majorAxis.y));
  if (majorRadius === 0) throw new Error("Ellipse major axis endpoint must differ from the center.");
  const ratio = minorRadius / majorRadius;
  const start = parameters ? normalizeAngle(parameters.startDegrees) : 0;
  const sweep = parameters ? normalizeAngle(normalizeAngle(parameters.endDegrees) - start) * (Math.PI / 180) : fullTurn;
  const ellipse: Ellipse = { kind: "ellipse", center, majorAxis, ratio, startParameter: start * (Math.PI / 180), sweepParameter: sweep };
  validateEllipse(ellipse);
  return ellipse;
}

const midpointCache = new WeakMap<Ellipse, Point>();

export function ellipseMidpoint(ellipse: Ellipse): Point {
  const cached = midpointCache.get(ellipse);
  if (cached) return cached;
  const at = (fraction: number): Point => {
    const point = Object.freeze(ellipsePointAt(ellipse, fraction));
    if (Object.isFrozen(ellipse)) midpointCache.set(ellipse, point);
    return point;
  };
  if (ellipse.ratio === 1 || isFullEllipse(ellipse)) return at(0.5);

  // Dimensionless speed on the normalized interval. The common major radius and
  // sweep factor cancel in the half-length equation, even for very small arcs.
  let evaluations = 0;
  const speed = (fraction: number) => {
    if (++evaluations > 65536) throw new Error("Ellipse arclength exceeded its numerical evaluation budget.");
    const { x, y } = components(parameterAt(ellipse, fraction));
    return Math.hypot(y, ellipse.ratio * x);
  };
  const simpson = (width: number, first: number, middle: number, last: number) => width * (first + 4 * middle + last) / 6;
  type Panel = Readonly<{ start: number; end: number; length: number }>;
  function integrate(low: number, high: number, tolerance: number, panels?: Panel[]): number {
    function refine(a: number, b: number, fa: number, fm: number, fb: number, estimate: number, error: number, depth: number): number {
      const middle = (a + b) / 2;
      const leftSpeed = speed((a + middle) / 2);
      const rightSpeed = speed((middle + b) / 2);
      const left = simpson(middle - a, fa, leftSpeed, fm);
      const right = simpson(b - middle, fm, rightSpeed, fb);
      const delta = left + right - estimate;
      if (Math.abs(delta) <= 15 * error) {
        const length = left + right + delta / 15;
        panels?.push({ start: a, end: b, length });
        return length;
      }
      if (depth === 0) throw new Error("Ellipse arclength could not converge at the requested precision.");
      return refine(a, middle, fa, leftSpeed, fm, left, error / 2, depth - 1) +
        refine(middle, b, fm, rightSpeed, fb, right, error / 2, depth - 1);
    }
    const fa = speed(low);
    const fm = speed((low + high) / 2);
    const fb = speed(high);
    return refine(low, high, fa, fm, fb, simpson(high - low, fa, fm, fb), tolerance, 26);
  }
  // Split at all speed extrema to avoid symmetry hiding variation from quadrature samples.
  const stops = [0, ...[0, Math.PI / 2, Math.PI, 1.5 * Math.PI]
    .map(parameter => ellipseParameterFraction(ellipse, parameter))
    .filter(fraction => fraction > 0 && fraction < 1).sort((a, b) => a - b), 1];
  const panels: Panel[] = [];
  let length = 0;
  for (const [i, end] of stops.slice(1).entries()) {
    const start = stops[i];
    const estimate = simpson(end - start, speed(start), speed((start + end) / 2), speed(end));
    length += integrate(start, end, estimate * 2e-13, panels);
  }
  const tolerance = length * 1e-12;
  let remainder = length / 2;
  let index = 0;
  while (index < panels.length - 1 && remainder > panels[index].length) remainder -= panels[index++].length;
  const panel = panels[index];
  if (remainder <= tolerance) return at(panel.start);
  if (panel.length - remainder <= tolerance) return at(panel.end);

  let low = panel.start;
  let high = panel.end;
  for (let iteration = 0; iteration < 52; iteration++) {
    const middle = (low + high) / 2;
    const partial = integrate(panel.start, middle, tolerance / 8);
    if (Math.abs(partial - remainder) <= tolerance) return at(middle);
    if (partial < remainder) low = middle;
    else high = middle;
  }
  throw new Error("Ellipse arclength midpoint could not converge at the requested precision.");
}

export function ellipseLocalCubics(ellipse: Ellipse) {
  const count = Math.ceil(ellipse.sweepParameter / (Math.PI / 8));
  const step = ellipse.sweepParameter / count;
  const tangentScale = 4 / 3 * Math.tan(step / 4);
  return Array.from({ length: count }, (_, index) => {
    const from = parameterAt(ellipse, index / count);
    const to = parameterAt(ellipse, (index + 1) / count);
    const start = relativePoint(ellipse, from);
    const end = relativePoint(ellipse, to);
    const a = relativePoint(ellipse, from, true);
    const b = relativePoint(ellipse, to, true);
    return { start, end, first: { x: start.x + a.x * tangentScale, y: start.y + a.y * tangentScale },
      second: { x: end.x - b.x * tangentScale, y: end.y - b.y * tangentScale } };
  });
}
