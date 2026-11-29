import { compareFraction, type ExactBezierPole, type Fraction } from "./bernstein.ts";
import { lattice } from "./analytic.ts";
import { fullTurn, type Ellipse } from "./ellipse.ts";
import { enclosedQuarterAngle, enclosedSinCos, negateFixed, scaledRatioBounds, trigScale, type Fixed } from "./fixed-trig.ts";

export type ExactVector = Readonly<{ x: bigint; y: bigint }>;
type Patch = readonly ExactBezierPole[];
export type EllipseChartLimits = Readonly<{ low: readonly [Fraction, Fraction]; high: readonly [Fraction, Fraction] }>;

const unit = lattice(1);
export const ellipseTurn = lattice(fullTurn);
export const ellipseCardinalPhases = [0, Math.PI / 2, Math.PI, 1.5 * Math.PI, fullTurn].map(lattice);
const zero = { n: 0n, d: 1n };
const one = { n: 1n, d: 1n };

export const ellipseDenominatorControls = [1n, 1n, 2n];
export const ellipseCosineControls = [1n, 1n, 0n];
export const ellipseSineControls = [0n, 1n, 2n];
const negate = ({ x, y }: ExactVector): ExactVector => ({ x: -x, y: -y });
export const normalizeEllipsePhase = (phase: bigint): bigint => (phase % ellipseTurn + ellipseTurn) % ellipseTurn;

// Exact binary64 source center in lattice integers. Axes carry a second
// lattice factor to retain the original ratio product without rounding.
export function ellipseBasis(ellipse: Ellipse) {
  const x = lattice(ellipse.majorAxis.x);
  const y = lattice(ellipse.majorAxis.y);
  const ratio = lattice(ellipse.ratio);
  return { center: { x: lattice(ellipse.center.x), y: lattice(ellipse.center.y) },
    major: { x: x * unit, y: y * unit }, minor: { x: -y * ratio, y: x * ratio } };
}

export function ellipseChartAxes(major: ExactVector, minor: ExactVector, quarter: number): readonly [ExactVector, ExactVector] {
  switch (quarter) {
    case 0: return [major, minor];
    case 1: return [minor, negate(major)];
    case 2: return [negate(major), negate(minor)];
    default: return [negate(minor), major];
  }
}

export function ellipseDirections(native: bigint): Readonly<{ cos: Fixed; sin: Fixed }> {
  const phase = normalizeEllipsePhase(native);
  const exact = ellipseCardinalPhases.indexOf(phase);
  if (exact >= 0) {
    const values = [trigScale, 0n, -trigScale, 0n];
    const c = values[exact];
    const s = values[(exact + 3) % 4];
    return { cos: [c, c], sin: [s, s] };
  }
  return enclosedSinCos(phase, unit);
}

export function ellipsePhaseHull(frame: ReturnType<typeof ellipseBasis>, phase: bigint): Patch {
  const { cos, sin } = ellipseDirections(phase);
  const w = unit * trigScale;
  // The four corners enclose both trigonometric errors with their signs
  // retained even when world coordinates nearly cancel.
  return cos.flatMap(c => sin.map(s => ({
    x: frame.center.x * w + frame.major.x * c + frame.minor.x * s,
    y: frame.center.y * w + frame.major.y * c + frame.minor.y * s, w,
  })));
}

export function ellipseChartLimit(phase: bigint, quarter: number): readonly [Fraction, Fraction] {
  if (phase === ellipseCardinalPhases[quarter]) return [zero, zero];
  if (phase === ellipseCardinalPhases[quarter + 1]) return [one, one];
  const { cos, sin } = ellipseDirections(phase);
  const [c, s] = quarter === 0 ? [cos, sin] : quarter === 1 ? [sin, negateFixed(cos)]
    : quarter === 2 ? [negateFixed(cos), negateFixed(sin)] : [negateFixed(sin), cos];
  const denominator = [trigScale + c[0], trigScale + c[1]];
  const lo = { n: s[0], d: denominator[1] };
  const hi = { n: s[1], d: denominator[0] };
  return [compareFraction(lo, zero) < 0n ? zero : lo, compareFraction(hi, one) > 0n ? one : hi];
}

export function ellipseChartAdmission(limits: EllipseChartLimits, lower: Fraction, upper: Fraction): "outside" | "inside" | "unresolved" {
  if (compareFraction(upper, limits.low[0]) < 0n || compareFraction(lower, limits.high[1]) > 0n) return "outside";
  return compareFraction(lower, limits.low[1]) >= 0n && compareFraction(upper, limits.high[0]) <= 0n ? "inside" : "unresolved";
}

export type RationalConicFrame = Readonly<{
  center: ExactVector; major: ExactVector; minor: ExactVector; denominator: bigint;
}>;

export function ellipseConicFrame(ellipse: Ellipse): RationalConicFrame {
  const { center, major, minor } = ellipseBasis(ellipse);
  return { center: { x: center.x * unit, y: center.y * unit }, major, minor, denominator: unit };
}

/** Rational quarter curve in world lattice coordinates. */
export function conicChartPatch(frame: RationalConicFrame, quarter: number): Patch {
  const [a, b] = ellipseChartAxes(frame.major, frame.minor, quarter);
  return ellipseDenominatorControls.map((w, index) => ({
    x: frame.center.x * w + a.x * ellipseCosineControls[index] + b.x * ellipseSineControls[index],
    y: frame.center.y * w + a.y * ellipseCosineControls[index] + b.y * ellipseSineControls[index],
    w: frame.denominator * w,
  }));
}

export function ellipseAngularBounds(quarter: number, offset: bigint, lower: Fraction, upper: Fraction): Fixed {
  const lo = enclosedQuarterAngle(lower.n, lower.d, quarter)[0];
  const hi = enclosedQuarterAngle(upper.n, upper.d, quarter)[1];
  const lap = scaledRatioBounds(offset, unit);
  return [lo + lap[0], hi + lap[1]];
}

