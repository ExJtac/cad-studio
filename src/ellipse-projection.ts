import { bernsteinCellBounds, bernsteinProduct, bernsteinVariations, commonBernsteinRoot, compareFraction, distanceBounds, integerGcd,
  rationalCutFidelity, splitBernsteinRootCell, squarefreeBernstein, type ExactBezierPole, type DistanceBounds, type Fraction } from "./bernstein.ts";
import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { ellipsePointAt, ellipsePointAtParameter, fullTurn, isFullEllipse, type Ellipse } from "./ellipse.ts";
import { scaledRatioBounds, trigScale, type Fixed } from "./fixed-trig.ts";
import { conicChartPatch, ellipseBasis, ellipseConicFrame, ellipseChartAxes, ellipseChartLimit, ellipseChartAdmission, ellipsePhaseHull,
  ellipseAngularBounds, ellipseCosineControls, ellipseSineControls, ellipseDenominatorControls,
  ellipseTurn, ellipseCardinalPhases, normalizeEllipsePhase, type ExactVector, type EllipseChartLimits } from "./ellipse-chart.ts";

type Patch = readonly ExactBezierPole[];
type Chart = Readonly<{ quarter: number; lap: bigint; limits: EllipseChartLimits; polynomial: readonly bigint[] }>;
type PointCandidate = DistanceBounds & Readonly<{
  kind: "point"; phase?: bigint; endpoint?: "start" | "end"; patch: Patch; chart?: Chart;
  parameter?: Fraction; inside: boolean;
}>;
type RootCandidate = DistanceBounds & Readonly<{
  kind: "root"; chart: Chart; part: bigint; depth: number; polynomial: readonly bigint[];
  variation: number; patch: Patch; inside: boolean;
}>;
type Candidate = PointCandidate | RootCandidate;

export type EllipseStation = Readonly<{ parameter: number; point: Point; location: "start" | "end" | "interior" }>;
type StationWitness = Readonly<{ phase: bigint; angular: Fixed; chart?: Chart; bracket?: readonly [Fraction, Fraction] }>;

const unit = lattice(1);
const ambiguous = "Break has multiple equally near elliptical stations. Pick nearer the intended branch.";
const uncertain = "The nearest elliptical station is ambiguous at available precision. Pick nearer the intended branch.";
const resource = "Break could not certify the nearest elliptical station within its search budget. Pick nearer the intended branch.";
const precision = "Break cannot retain a faithful elliptical station at available precision. Choose a distinguishable cut or move the ellipse nearer the origin.";
const limit = 1152;
const workLimit = 8192;
const dot = (a: ExactVector, b: ExactVector) => a.x * b.x + a.y * b.y;

function chartPolynomial(a: ExactVector, b: ExactVector, offset: ExactVector): readonly bigint[] {
  const c = dot(offset, b);
  const s = dot(offset, a);
  const bend = dot(b, b) - dot(a, a);
  const linear = ellipseCosineControls.map((value, i) => c * value - s * ellipseSineControls[i]);
  const first = bernsteinProduct(linear, ellipseDenominatorControls);
  const fourth = bernsteinProduct(ellipseSineControls, ellipseCosineControls);
  const result = first.map((value, i) => value + bend * fourth[i]);
  const common = result.reduce((factor, value) => factor === 1n ? factor : integerGcd(factor, value), 0n);
  return common > 1n ? result.map(value => value / common) : result;
}

const witnesses = new WeakMap<EllipseStation, StationWitness>();
const lastProjection = new WeakMap<Ellipse, { pick: Point; station: EllipseStation }>();

export function ellipseStationPhase(station: EllipseStation): bigint {
  return witnesses.get(station)!.phase;
}

export function compareCoincidentEllipseStations(a: EllipseStation, b: EllipseStation): "same" | "distinct" | "unknown" {
  if (a === b) return "same";
  const first = witnesses.get(a);
  const second = witnesses.get(b);
  if (!first || !second) return "unknown";
  if (first.angular[1] < second.angular[0] || second.angular[1] < first.angular[0]) return "distinct";
  if (a.location !== "interior" || b.location !== "interior") {
    return a.location === b.location ? "same" : "distinct";
  }
  if (first.angular[0] === first.angular[1] && second.angular[0] === second.angular[1]) return "same";
  const p = first.chart;
  const q = second.chart;
  const left = first.bracket;
  const right = second.bracket;
  if (!p || !q || !left || !right || p.quarter !== q.quarter || p.lap !== q.lap) return "unknown";
  const ab = compareFraction(left[1], right[0]);
  const ba = compareFraction(right[1], left[0]);
  if (ab < 0n || ba < 0n) return "distinct";
  if (compareFraction(left[0], left[1]) === 0n && compareFraction(right[0], right[1]) === 0n) return "same";
  const lower = compareFraction(left[0], right[0]) >= 0n ? left[0] : right[0];
  const upper = compareFraction(left[1], right[1]) <= 0n ? left[1] : right[1];
  // A shared endpoint of open isolation brackets cannot identify their
  // interior roots. A singleton strictly inside the other bracket can.
  if (ab > 0n && ba > 0n && commonBernsteinRoot(p.polynomial, q.polynomial, lower, upper)) return "same";
  return "unknown";
}

function station(ellipse: Ellipse, candidate: Candidate, x: bigint, y: bigint): EllipseStation | undefined {
  if (!candidate.inside || (candidate.kind === "root" && candidate.variation !== 1)) return;
  const start = lattice(ellipse.startParameter);
  const end = start + lattice(ellipse.sweepParameter);
  const anchored = candidate.kind === "point" ? candidate.phase : undefined;
  const endpoint = candidate.kind === "point" ? candidate.endpoint : undefined;
  const chart = candidate.chart;
  const bracket = candidate.kind === "root" ? bernsteinCellBounds(candidate.part, candidate.depth)
    : candidate.parameter ? [candidate.parameter, candidate.parameter] as const : undefined;
  // Until the chart interval has narrowed to native angle significance,
  // its angle bounds cannot select one floating-point parameter.
  if (candidate.kind === "root") {
    const significance = candidate.chart.quarter || candidate.chart.lap ? 1n << BigInt(candidate.depth) : candidate.part;
    if (significance < (1n << 52n) && candidate.depth < 1074) return;
  }
  const angular = anchored !== undefined ? scaledRatioBounds(anchored, unit) : ellipseAngularBounds(chart!.quarter, chart!.lap, ...bracket!);
  const lap = chart?.lap ?? (anchored !== undefined && anchored >= ellipseTurn ? ellipseTurn : 0n);
  const offset = scaledRatioBounds(lap, unit);
  const parameter = anchored !== undefined ? roundLatticeRatio(normalizeEllipsePhase(anchored), 1n)
    : roundLatticeRatio((angular[0] - offset[1]) * unit, trigScale);
  if (anchored === undefined && parameter !== roundLatticeRatio((angular[1] - offset[0]) * unit, trigScale)) return;
  if (!(parameter >= 0 && parameter < fullTurn)) throw new GeometryDomainError(precision);
  const phase = anchored ?? lattice(parameter) + lap;
  if (!endpoint && !isFullEllipse(ellipse) && !(phase > start && phase < end)) throw new GeometryDomainError(precision);
  const point = endpoint ? ellipsePointAt(ellipse, endpoint === "start" ? 0 : 1) : ellipsePointAtParameter(ellipse, parameter);
  const realized = { x: lattice(point.x), y: lattice(point.y), w: 1n };
  if (!rationalCutFidelity(realized, candidate.patch, x, y)) return;
  const result: EllipseStation = { parameter, point, location: endpoint ?? "interior" };
  witnesses.set(result, { phase, angular, chart, bracket });
  return result;
}

function findNearest(ellipse: Ellipse, pick: Point): EllipseStation {
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new GeometryDomainError("Enter a finite ellipse break point.");
  const frame = ellipseBasis(ellipse);
  const conic = ellipseConicFrame(ellipse);
  const x = lattice(pick.x);
  const y = lattice(pick.y);
  const relative = { x: (frame.center.x - x) * unit, y: (frame.center.y - y) * unit };
  const start = lattice(ellipse.startParameter);
  const end = start + lattice(ellipse.sweepParameter);
  const closed = isFullEllipse(ellipse);
  const endpoint = (phase: bigint, endSide: "start" | "end"): PointCandidate => {
    const patch = ellipsePhaseHull(frame, phase);
    return { kind: "point", phase, endpoint: endSide, patch, inside: true, ...distanceBounds(patch, x, y) };
  };
  let candidates: Candidate[] = closed ? [] : [endpoint(start, "start"), endpoint(end, "end")];
  const root = (chart: Chart, part: bigint, depth: number, polynomial: readonly bigint[], patch: Patch): RootCandidate | undefined => {
    const variation = bernsteinVariations(polynomial);
    if (!variation) return;
    const relation = ellipseChartAdmission(chart.limits, ...bernsteinCellBounds(part, depth));
    if (relation === "outside") return;
    return { kind: "root", chart, part, depth, polynomial, patch, variation,
      inside: relation === "inside", ...distanceBounds(patch, x, y) };
  };
  // The second lap merely presents wrapped active ranges in their
  // original order. It never creates another alias of a full-ellipse seam.
  for (const lap of [0n, ellipseTurn]) for (let quarter = 0; quarter < 4; quarter++) {
    const first = ellipseCardinalPhases[quarter] + lap;
    const last = ellipseCardinalPhases[quarter + 1] + lap;
    const low = start > first ? start : first;
    const high = end < last ? end : last;
    if (low >= high) continue;
    const [a, b] = ellipseChartAxes(frame.major, frame.minor, quarter);
    const polynomial = chartPolynomial(a, b, relative);
    if (polynomial.every(value => value === 0n)) throw new GeometryDomainError(ambiguous);
    const limits = { low: ellipseChartLimit(low - lap, quarter), high: ellipseChartLimit(high - lap, quarter) };
    const chart = { quarter, lap, limits, polynomial };
    const patch = conicChartPatch(conic, quarter);
    if (!polynomial[0] && (first > start || closed) && first < end && low === first) {
      const point = [patch[0]];
      candidates.push({ kind: "point", phase: first, patch: point, inside: true, ...distanceBounds(point, x, y) });
    }
    const interior = root(chart, 0n, 0, squarefreeBernstein(polynomial), patch);
    if (interior) candidates.push(interior);
  }
  let work = 0;
  while (candidates.length) {
    const admissible = candidates.filter(candidate => candidate.inside);
    if (admissible.length) {
      const best = admissible.reduce((a, b) => compareFraction(a.upper, b.upper) < 0n ? a : b).upper;
      candidates = candidates.filter(candidate => compareFraction(candidate.lower, best) <= 0n);
    }
    if (candidates.length === 1) {
      const result = station(ellipse, candidates[0], x, y);
      if (result) return result;
      if (candidates[0].kind === "point") throw new GeometryDomainError(precision);
    }
    if (candidates.every(candidate => candidate.kind === "point")) {
      const exactTies = candidates.every(candidate => candidate.inside && compareFraction(candidate.lower, candidate.upper) === 0n);
      throw new GeometryDomainError(exactTies ? ambiguous : candidates.every(candidate => candidate.inside) ? uncertain : precision);
    }
    candidates = candidates.flatMap(candidate => {
      if (candidate.kind === "point") return [candidate];
      if (++work > workLimit) throw new GeometryDomainError(resource);
      if (candidate.depth >= limit) throw new GeometryDomainError(candidates.length > 1 ? uncertain : precision);
      const [left, right] = splitBernsteinRootCell(candidate);
      const next: Candidate[] = [];
      const low = root(candidate.chart, left.part, left.depth, left.polynomial, left.patch);
      const high = root(candidate.chart, right.part, right.depth, right.polynomial, right.patch);
      if (low) next.push(low);
      if (high) next.push(high);
      if (left.polynomial.at(-1) === 0n) {
        const parameter = bernsteinCellBounds(left.part, left.depth)[1];
        const status = ellipseChartAdmission(candidate.chart.limits, parameter, parameter);
        if (status !== "outside") {
          const patch = [left.patch.at(-1)!];
          next.push({ kind: "point", parameter, patch, chart: candidate.chart, inside: status === "inside", ...distanceBounds(patch, x, y) });
        }
      }
      return next;
    });
  }
  throw new GeometryDomainError(precision);
}

export function nearestEllipseStation(ellipse: Ellipse, pick: Point): EllipseStation {
  if (!Object.isFrozen(ellipse)) return findNearest(ellipse, pick);
  const old = lastProjection.get(ellipse);
  if (old && old.pick.x === pick.x && old.pick.y === pick.y) return old.station;
  const station = findNearest(ellipse, pick);
  lastProjection.set(ellipse, { pick: { ...pick }, station });
  return station;
}
