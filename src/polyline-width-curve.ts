import { encloseLatticeLength, exactDelta, GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { maximumExpansionCost, vectorPathCommandCost } from "./ink-geometry.ts";
import { polylineArcFromBulge, type CurvedPolylineSegment } from "./polyline.ts";
import { polylineWidthNumerator, type PolylineWidth } from "./polyline-width.ts";

type Vector = ReturnType<typeof exactDelta>;
export type WidthCap = Readonly<{ left: Point; right: Point }>;
type ArcWidthFrame = Readonly<{
  arc: CurvedPolylineSegment; widths: PolylineWidth; direction: Vector; normal: Vector;
  sum: Vector; norm: bigint; sign: bigint; radiusNumerator: bigint; radiusDenominator: bigint;
  centerNumerator: Vector; centerDenominator: bigint; midpointAngle: number; sweep: number;
  endpointCaps: readonly [WidthCap, WidthCap];
}>;
export type WidthRail = Readonly<{
  frame: ArcWidthFrame; side: "inner" | "outer" | "opposite";
  start: number; end: number; first: Point; last: Point;
  stops: Readonly<{ x: readonly number[]; y: readonly number[] }>;
  subdivisions: number;
}>;
export type RadialWidthPatch = Readonly<{
  kind: "radial"; outer: WidthRail; inner?: WidthRail; center?: Point; touchesCenter: boolean; clockwise: boolean;
}>;

const unit = lattice(1);
const trigUnit = unit * unit;
const sublattice = 1n << 128n;
const precision = "The curved polyline width cannot be represented at this precision. Move the segment nearer the origin or change its width.";
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y;
const cross = (a: Vector, b: Vector) => a.x * b.y - a.y * b.x;

function centerPoint(frame: ArcWidthFrame): Point {
  const { centerNumerator, centerDenominator } = frame;
  return Object.freeze({ x: roundLatticeRatio(centerNumerator.x, centerDenominator), y: roundLatticeRatio(centerNumerator.y, centerDenominator) });
}

function radialAt(frame: ArcWidthFrame, t: number): Vector {
  const turn = (t - .5) * frame.sweep;
  const sine = lattice(Math.sin(turn)) * unit;
  // Keep the shallow cosine displacement in the exact rational expression.
  const small = lattice(Math.sin(turn / 2));
  const cosine = Math.abs(turn) < Math.PI / 4 ? trigUnit - 2n * small * small : lattice(Math.cos(turn)) * unit;
  const { sign, direction, normal } = frame;
  return {
    x: sign * (direction.x * sine - normal.x * cosine),
    y: sign * (direction.y * sine - normal.y * cosine),
  };
}

function railPoint(frame: ArcWidthFrame, side: WidthRail["side"] | "centerline", t: number): Point {
  if (t === 0 || t === 1) {
    if (side === "centerline") return t === 0 ? frame.arc.start : frame.arc.end;
    const cap = frame.endpointCaps[t];
    return (side === "outer") === (frame.sign > 0n) ? cap.right : cap.left;
  }
  const radialDirection = radialAt(frame, t);
  const { radiusNumerator, norm } = frame;
  const width = side === "centerline" ? 0n : polylineWidthNumerator(frame.widths, lattice(t), unit) * (side === "outer" ? 1n : -1n);
  const radiusBase = frame.centerDenominator * trigUnit;
  const widthDenominator = 2n * unit * trigUnit;
  const coordinate = (axis: keyof Point) => {
    const radial = radialDirection[axis];
    const base = frame.centerNumerator[axis] * trigUnit + 2n * radial * radiusNumerator;
    const offset = radial * width;
    const [lo, hi] = encloseLatticeLength(offset * offset, norm * widthDenominator ** 2n, sublattice);
    const factor = offset < 0n ? -1n : 1n;
    const divide = radiusBase * sublattice;
    const a = roundLatticeRatio(base * sublattice + factor * lo * radiusBase, divide);
    const b = roundLatticeRatio(base * sublattice + factor * hi * radiusBase, divide);
    if (a !== b) throw new GeometryDomainError(precision);
    return a;
  };
  return Object.freeze({ x: coordinate("x"), y: coordinate("y") });
}

export function widthRailPoint(rail: WidthRail, t: number): Point {
  if (t === rail.start) return rail.first;
  if (t === rail.end) return rail.last;
  return railPoint(rail.frame, rail.side, t);
}

function radiusSign(frame: ArcWidthFrame, width: number): bigint {
  const { norm, radiusNumerator, radiusDenominator } = frame;
  return 4n * norm * radiusNumerator ** 2n - (lattice(width) * radiusDenominator) ** 2n;
}

function splitAtCenter(frame: ArcWidthFrame): number {
  const { norm, radiusNumerator, radiusDenominator, widths } = frame;
  const [lo, hi] = encloseLatticeLength(4n * norm * radiusNumerator ** 2n, radiusDenominator ** 2n, sublattice);
  const first = lattice(widths.start) * sublattice;
  const delta = (lattice(widths.end) - lattice(widths.start)) * sublattice;
  const a = roundLatticeRatio((lo - first) * unit, delta);
  const b = roundLatticeRatio((hi - first) * unit, delta);
  if (!(a > 0 && a <= 1) || a !== b) throw new GeometryDomainError(precision);
  return a;
}

function railStops(frame: ArcWidthFrame, side: WidthRail["side"], start: number, end: number) {
  const scale = Math.max(frame.arc.arc.radius, frame.widths.start, frame.widths.end);
  const factor = side === "outer" ? 1 : -1;
  const slope = factor * ((frame.widths.end - frame.widths.start) / scale) / 2;
  const sign = side === "opposite" ? -1 : 1;
  const phase = (t: number) => {
    const half = ((frame.widths.start / scale) * (1 - t) + (frame.widths.end / scale) * t) / 2;
    const radius = frame.arc.arc.radius / scale + factor * half;
    const angle = frame.midpointAngle + (t - .5) * frame.sweep;
    // Continuously approach the zero-radius endpoint from this rail's side.
    const angular = Math.sign(frame.sweep) * sign * (Math.max(0, sign * radius) * Math.abs(frame.sweep));
    return angle + Math.atan2(angular, slope);
  };
  // The tangent phase derivative is sweep*(1+slope²/(slope²+sweep²*r²)).
  // Its sign is therefore fixed, including on the opposite-angle contribution.
  const first = phase(start), last = phase(end);
  const quarter = Math.PI / 2;
  const x = [start], y = [start];
  for (let k = Math.ceil(Math.min(first, last) / quarter); k <= Math.floor(Math.max(first, last) / quarter); k++) {
    const target = k * quarter;
    if (target === first || target === last) continue;
    let lo = start, hi = end;
    for (;;) {
      const middle = (lo + hi) / 2;
      if (middle === lo || middle === hi) break;
      if ((phase(middle) < target) === (last > first)) lo = middle;
      else hi = middle;
    }
    const stops = k % 2 ? x : y;
    for (const t of [lo,hi]) if (t > start && t < end) stops.push(t);
  }
  const ordered = (stops: number[]) => Object.freeze([...new Set([...stops, end])].sort((a, b) => a - b));
  return Object.freeze({ x: ordered(x), y: ordered(y) });
}

function subdivisions(frame: ArcWidthFrame, start: number, end: number) {
  const { widths, arc } = frame;
  const width = Math.max(widths.start, widths.end);
  const scale = Math.max(arc.arc.radius, width);
  // The interpolation through four equally spaced points has error
  // <= max|F''''|*interval^4/432. Bound the invariant at the source scale.
  const angle = Math.abs(frame.sweep) * (end - start);
  if (angle === 0) return 1;
  const slope = Math.abs(widths.end - widths.start) / scale * ((end - start) / 2);
  const factor = (arc.arc.radius / scale + width / scale / 2) * angle + 4 * slope;
  const tolerance = Math.min(Math.log(width) - Math.log(1024), Math.log(arc.chord.length) - Math.log(8388608));
  const logarithm = (Math.log(scale) + 3 * Math.log(angle) + Math.log(factor) - Math.log(432) - tolerance) / 4;
  const count = Math.max(1, Math.ceil(Math.exp(logarithm)));
  if (count * vectorPathCommandCost(6) > maximumExpansionCost) {
    throw new GeometryDomainError("The curved polyline width exceeds the vector planning budget. Use a larger width or simplify the path.");
  }
  return count;
}

export function curvedWidthPatches(
  arc: CurvedPolylineSegment, widths: PolylineWidth, endpointCaps: readonly [WidthCap, WidthCap],
): { patches: readonly RadialWidthPatch[]; sections: readonly (WidthCap & { center: Point })[] } {
  const direction = exactDelta(arc.end, arc.start);
  const norm = dot(direction, direction);
  const normal = { x: -direction.y, y: direction.x };
  const sum = { x: lattice(arc.start.x) + lattice(arc.end.x), y: lattice(arc.start.y) + lattice(arc.end.y) };
  const bulge = lattice(Math.abs(arc.bulge));
  const sign = arc.bulge < 0 ? -1n : 1n;
  const radiusNumerator = unit * unit + bulge * bulge;
  const radiusDenominator = 4n * unit * bulge;
  const shift = sign * (unit * unit - bulge * bulge);
  const frame: ArcWidthFrame = Object.freeze({
    arc, widths, direction: Object.freeze(direction), normal: Object.freeze(normal), sum: Object.freeze(sum),
    norm, sign, radiusNumerator, radiusDenominator,
    centerNumerator: Object.freeze({
      x: sum.x * radiusDenominator + 2n * shift * normal.x,
      y: sum.y * radiusDenominator + 2n * shift * normal.y,
    }),
    centerDenominator: 2n * radiusDenominator,
    midpointAngle: Math.atan2(-Number(sign) * arc.chord.axis.x, Number(sign) * arc.chord.axis.y),
    sweep: 4 * Math.atan(arc.bulge), endpointCaps: Object.freeze(endpointCaps),
  });

  const a = radiusSign(frame, widths.start);
  const b = radiusSign(frame, widths.end);
  const cut = a * b < 0n ? splitAtCenter(frame) : undefined;
  if (cut === 1) {
    // The crossing is interior by the exact radius tests, but its station
    // rounds to the endpoint. Use the same geometric rail frame measured
    // from that end, where the complementary fraction can still be kept.
    const reversedArc = polylineArcFromBulge(arc.end, arc.start, -arc.bulge);
    const swapped = ({ left, right }: WidthCap) => ({ left: right, right: left });
    const result = curvedWidthPatches(reversedArc, { start: widths.end, end: widths.start },
      [swapped(endpointCaps[1]), swapped(endpointCaps[0])]);
    return {
      patches: result.patches,
      sections: [...result.sections].reverse().map(section => Object.freeze({ center: section.center, ...swapped(section) })),
    };
  }
  const splits = cut === undefined ? [0, 1] : [0, cut, 1];
  const isCenter = (t: number) => t === cut || (t === 0 ? a === 0n : t === 1 && b === 0n);
  const centered = a <= 0n || b <= 0n;
  const center = centered ? centerPoint(frame) : undefined;
  const patches: RadialWidthPatch[] = [];
  for (let i = 1; i < splits.length; i++) {
    const start = splits[i - 1], end = splits[i];
    const coversCenter = (start === 0 && a < 0n) || (end === 1 && b < 0n) || (a === 0n && b === 0n);
    const makeRail = (side: WidthRail["side"]): WidthRail => {
      const point = (t: number) => side !== "outer" && isCenter(t) ? center! : railPoint(frame, side, t);
      return Object.freeze({
        frame, side, start, end, first: point(start), last: point(end), stops: railStops(frame, side, start, end),
        subdivisions: subdivisions(frame, start, end),
      });
    };
    patches.push(Object.freeze({
      kind: "radial", outer: makeRail("outer"),
      ...(coversCenter ? { center } : { inner: makeRail("inner") }),
      touchesCenter: coversCenter || isCenter(start) || isCenter(end), clockwise: sign < 0n,
    }));
    if (coversCenter && (a < 0n || b < 0n)) {
      patches.push(Object.freeze({ kind: "radial", outer: makeRail("opposite"), center, touchesCenter: true, clockwise: sign < 0n }));
    }
  }
  const sections = [.25, .5, .75].map(t => {
    const center = railPoint(frame, "centerline", t);
    const inner = railPoint(frame, "inner", t);
    const outer = railPoint(frame, "outer", t);
    const achieved = exactDelta(outer, inner);
    const target = polylineWidthNumerator(frame.widths, lattice(t), unit);
    const precisionFactor = 1n << 26n;
    const radial = radialAt(frame, t);
    const denominator = unit * trigUnit;
    for (const axis of ["x", "y"] as const) {
      const expected = radial[axis] * target;
      const [lo, hi] = encloseLatticeLength(expected * expected, frame.norm * denominator ** 2n, sublattice);
      const actual = (expected < 0n ? -achieved[axis] : achieved[axis]) * sublattice;
      if (precisionFactor * (hi - actual) * unit > target * sublattice ||
          precisionFactor * (actual - lo) * unit > target * sublattice) throw new GeometryDomainError(precision);
    }
    return Object.freeze(sign > 0n ? { center, left: inner, right: outer } : { center, left: outer, right: inner });
  });
  return { patches, sections };
}

export function widthRailExtrema(rail: WidthRail): readonly Point[] {
  return [...new Set([...rail.stops.x, ...rail.stops.y])].map(t => widthRailPoint(rail, t));
}

// Scale exact dot and determinant together before atan2, preserving the
// angular position relative to the centerline's midpoint ray.
function relativeAngle(dot_: bigint, cross_: bigint) {
  const length = (n: bigint) => (n < 0n ? -n : n).toString(2).length;
  const shift = BigInt(Math.max(0, Math.max(length(dot_), length(cross_)) - 1022));
  const reduce = (n: bigint) => n < 0n ? -Number((-n) >> shift) : Number(n >> shift);
  return Math.atan2(reduce(cross_), reduce(dot_));
}

export function widthPatchContains(patch: RadialWidthPatch, point: Point): boolean {
  const { frame, start, end, side } = patch.outer;
  const opposite = side === "opposite" ? -1n : 1n;
  const radial = {
    x: (lattice(point.x) * frame.centerDenominator - frame.centerNumerator.x) * opposite,
    y: (lattice(point.y) * frame.centerDenominator - frame.centerNumerator.y) * opposite,
  };
  const norm = dot(radial, radial);
  if (norm === 0n) return patch.touchesCenter;
  const midpoint = { x: -frame.sign * frame.normal.x, y: -frame.sign * frame.normal.y };
  const angle = relativeAngle(dot(midpoint, radial), cross(midpoint, radial));
  const t = angle / frame.sweep + .5;
  if (t < start || t > end) return false;
  // Compare local radial distances before rounding, including the signed
  // interval on the opposite side of center.
  const [pointLo, pointHi] = encloseLatticeLength(norm, frame.centerDenominator ** 2n, sublattice);
  const [radiusLo, radiusHi] = encloseLatticeLength(frame.norm * frame.radiusNumerator ** 2n, frame.radiusDenominator ** 2n, sublattice);
  const factor = 2n * unit;
  const width = polylineWidthNumerator(frame.widths, lattice(t), unit) * sublattice;
  if (side === "opposite") return (pointLo + radiusLo) * factor <= width;
  if ((pointLo - radiusHi) * factor > width) return false;
  return patch.inner === undefined || (radiusLo - pointHi) * factor <= width;
}

function cubicControl(a: number, b: number, c: number, d: number, reverse: boolean) {
  // Interpolate at 0, 1/3, 2/3 and 1 in lattice units; neither a large
  // translation nor an intermediate product enters binary64.
  return reverse ? roundLatticeRatio(6n * lattice(a) - 27n * lattice(b) + 54n * lattice(c) - 15n * lattice(d), 18n)
    : roundLatticeRatio(-15n * lattice(a) + 54n * lattice(b) - 27n * lattice(c) + 6n * lattice(d), 18n);
}

export function widthRailCommands(rail: WidthRail, forward: boolean, project: (point: Point) => Point): string | undefined {
  const commands: string[] = [];
  const a = forward ? rail.start : rail.end;
  const b = forward ? rail.end : rail.start;
  for (let index = 0; index < rail.subdivisions; index++) {
    const t = (part: number) => part === 0 ? a : part === 1 ? b : a * (1 - part) + b * part;
    const samples = [0, 1 / 3, 2 / 3, 1].map(part => project(widthRailPoint(rail, t((index + part) / rail.subdivisions))));
    if (!samples.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return;
    const [first, q1, q2, last] = samples;
    const handle = (reverse: boolean) => {
      const component = (axis: keyof Point) => cubicControl(first[axis], q1[axis], q2[axis], last[axis], reverse);
      return `${component("x")} ${component("y")}`;
    };
    commands.push(`C ${handle(false)} ${handle(true)} ${last.x} ${last.y}`);
  }
  return commands.join(" ");
}
