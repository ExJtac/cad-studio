import { GeometryDomainError, lattice } from "./analytic.ts";
import { sameExactBezierPoint } from "./bernstein.ts";
import { hasSplineFitData, independentFitExchange } from "./spline-edit.ts";
import { exactSplineBezierPatch, spliceSplineIntervals, splineAffineFrame, splineDomain, SplineIntervalPrecisionError, splineSpans, splineSubcurve,
  type Spline, type SplineIntervalMapping } from "./spline.ts";

export function splineRetainedInterval(source: Spline, from: number, to: number): Spline {
  return { ...splineSubcurve(source, from, to), ...independentFitExchange(source) };
}

export function splineSeamIsContinuous(source: Spline): boolean {
  const spans = splineSpans(source);
  return sameExactBezierPoint(exactSplineBezierPatch(source, spans.at(-1)!).at(-1)!,
    exactSplineBezierPatch(source, spans[0])[0]);
}

export function retainSplineCycle(source: Spline, from: number, to: number): {
  spline: Spline; intervals: readonly SplineIntervalMapping[];
} {
  const [start, end] = splineDomain(source);
  if (from === end) from = start;
  if (to === start) to = end;
  const direct = (a: number, b: number) => ({
    spline: splineRetainedInterval(source, a, b),
    intervals: [{ source: [a, b] as const, output: [a, b] as const }],
  });
  if (from < to) return direct(from, to);
  if (!splineSeamIsContinuous(source)) {
    throw new GeometryDomainError("The closed spline’s one-sided seam positions differ. Choose a retained interval that does not cross the seam.");
  }
  const wrapped = spliceSplineIntervals(splineRetainedInterval(source, from, end),
    splineRetainedInterval(source, start, to), lattice(end) - lattice(start));
  return { spline: { ...wrapped.spline, ...independentFitExchange(source) }, intervals: wrapped.intervals };
}

/** A synthetic tangent span can be reparameterized independently; the
 * original curve and every positive knot interval still need verification.
 */
export function appendSplineTangent(
  original: Spline, tangent: Spline, leading: boolean, preferredFrame = true,
): { spline: Spline; intervals: readonly SplineIntervalMapping[]; extension: readonly [number, number] } {
  const source = splineDomain(original);
  const stitch = (base: Spline, extension: Spline) => {
    const first = leading ? extension : base;
    const last = leading ? base : extension;
    const offset = lattice(splineDomain(first)[1]) - lattice(splineDomain(last)[0]);
    return spliceSplineIntervals(first, last, offset);
  };
  const reframe = () => {
    const base = splineAffineFrame(original, 0, 1);
    const extension = leading ? splineAffineFrame(tangent, -1, 0) : splineAffineFrame(tangent, 1, 2);
    return stitch(base, extension);
  };
  let merged: ReturnType<typeof stitch> | undefined;
  if (preferredFrame) {
    try {
      merged = stitch(original, tangent);
    } catch (error) {
      if (!(error instanceof SplineIntervalPrecisionError)) throw error;
    }
  }
  merged ??= reframe();
  const retained = leading ? 1 : 0;
  return { spline: { ...merged.spline, ...independentFitExchange(original) },
    intervals: [{ source, output: merged.intervals[retained].output }], extension: merged.intervals[1 - retained].output };
}

/** A committed edge edit removes facts tied to the old fit and full domain. */
export function removedSplineEdgeData(source: Spline): {
  removedFitData?: true; removedExchangeTolerances?: true;
} {
  return {
    ...(hasSplineFitData(source) ? { removedFitData: true as const } : {}),
    ...(source.exchange?.controlTolerance !== undefined || source.exchange?.knotTolerance !== undefined
      ? { removedExchangeTolerances: true as const } : {}),
  };
}
