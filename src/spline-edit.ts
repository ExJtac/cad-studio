import { GeometryDomainError, lattice, roundLatticeRatio } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { checkSplineFit, createFitSpline, fitParameters } from "./spline-fit.ts";
import { checkSplineControl, createControlSpline, reexpressSpline, refineSplineKnot, splineDomain, splineKnotUnits, splinePoint, splineSpans, splineSubcurve, type FitParameterization, type Spline, type SplineExchange, type SplineFit } from "./spline.ts";

export type SplineFitEdit =
  | Readonly<{ kind: "add-fit" | "move-fit"; index: number; point: Point }>
  | Readonly<{ kind: "delete-fit"; index: number }>
  | Readonly<{ kind: "fit-options"; parameterization?: FitParameterization; tolerance?: number;
      startTangent?: Point | null; endTangent?: Point | null; seamTangent?: Point | null }>
  | Readonly<{ kind: "kink-fit" } & ({ index: number } | { parameter: number })>
  | Readonly<{ kind: "open-fit" }>
  | Readonly<{ kind: "close-fit"; form?: "closed" | "periodic" }>
  | Readonly<{ kind: "convert-fit"; parameterization?: FitParameterization }>;

export type SplineControlFormEdit =
  | Readonly<{ kind: "open-control"; end?: number }>
  | Readonly<{ kind: "close-control"; form?: "closed" | "periodic" }>
  | Readonly<{ kind: "periodic-control" }>
  | Readonly<{ kind: "nonperiodic-control" }>;

export type SplineEdit = SplineFitEdit | SplineControlFormEdit
  | Readonly<{ kind: "move-control"; index: number; point: Point }>
  | Readonly<{ kind: "weight"; index: number; weight: number }>
  | Readonly<{ kind: "add-control"; after: number; point: Point; weight?: number; knot?: number }>
  | Readonly<{ kind: "delete-control"; index: number; knotIndex?: number }>
  | Readonly<{ kind: "insert-knot"; parameter: number }>
  | Readonly<{ kind: "elevate"; degree: number }>
  | Readonly<{ kind: "reverse" }>
  | Readonly<{ kind: "purge-fit" }>;

export type SplineEditResult = Readonly<{ spline: Spline; removedFitData: boolean }>;
const precision = "The spline edit cannot preserve its knot intervals at available precision.";
const abs = (value: bigint) => value < 0n ? -value : value;
const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const negate = ({ x, y }: Point): Point => ({ x: -x || 0, y: -y || 0 });

function controlIndex(spline: Spline, index: number): number {
  if (!Number.isInteger(index) || index < 1 || index > spline.controlPoints.length) {
    throw new GeometryDomainError("Specify an existing control vertex number.");
  }
  return index - 1;
}

function greville(spline: Spline, index: number): bigint {
  let sum = 0n;
  for (let i = 1; i <= spline.degree; i++) sum += splineKnotUnits(spline, index + i);
  return sum;
}

function cycleIndex(value: bigint, start: bigint, period: bigint): bigint {
  return ((value - start) % period + period) % period + start;
}

function sortedInsert(knots: readonly number[], parameter: number): readonly number[] {
  const after = knots.findIndex(knot => knot > parameter);
  return after < 0 ? [...knots, parameter] : [...knots.slice(0, after), parameter, ...knots.slice(after)];
}

function defaultInsertion(spline: Spline, after: number): number {
  const [start, end] = splineDomain(spline);
  const sum = greville(spline, after) + greville(spline, after + 1);
  const denominator = BigInt(2 * spline.degree);
  const wanted = spline.form === "periodic"
    ? cycleIndex(sum, lattice(start) * denominator, (lattice(end) - lattice(start)) * denominator)
    : sum;
  const candidate = roundLatticeRatio(wanted, denominator);
  if (candidate > start && candidate < end &&
      greville(spline, after) !== greville(spline, after + 1) &&
      spline.knots.filter(knot => knot === candidate).length < spline.degree + 1) return candidate;

  let best: { knot: number; distance: bigint } | undefined;
  for (let i = 1; i < spline.knots.length; i++) {
    const a = spline.knots[i - 1];
    const b = spline.knots[i];
    if (a < start || b > end || a >= b) continue;
    const midpoint = roundLatticeRatio(lattice(a) + lattice(b), 2n);
    if (midpoint <= a || midpoint >= b) continue;
    const distance = abs(lattice(midpoint) * denominator - wanted);
    if (!best || distance < best.distance) best = { knot: midpoint, distance };
  }
  if (!best) throw new GeometryDomainError("No distinct knot fits between those supports. Enter a representable interior knot explicitly.");
  return best.knot;
}

function selectedKnotToDelete(spline: Spline, index: number, override?: number): number {
  const [start, end] = splineDomain(spline);
  const periodic = spline.form === "periodic";
  const controlCount = spline.controlPoints.length - 1;
  if (controlCount < (periodic ? 2 : spline.degree + 1)) throw new GeometryDomainError("Deleting this vertex leaves too few spline controls.");
  const keepsDomain = (position: number) => {
    const afterDeletion = (i: number) => spline.knots[i < position ? i : i + 1];
    const first = periodic ? 0 : spline.degree;
    return afterDeletion(first) === start && afterDeletion(controlCount) === end;
  };
  if (override !== undefined) {
    const position = override - 1;
    if (!Number.isInteger(override) || position < 0 || position >= spline.knots.length || !keepsDomain(position)) {
      throw new GeometryDomainError("Choose an existing knot that can be removed without changing the spline domain.");
    }
    return position;
  }
  const wanted = greville(spline, index);
  const degree = BigInt(spline.degree);
  const site = periodic ? cycleIndex(wanted, lattice(start) * degree, (lattice(end) - lattice(start)) * degree) : wanted;
  let best: { index: number; distance: bigint } | undefined;
  for (let position = 0; position < spline.knots.length; position++) {
    if (!keepsDomain(position)) continue;
    const distance = abs(lattice(spline.knots[position]) * degree - site);
    if (!best || distance < best.distance) best = { index: position, distance };
  }
  if (!best) throw new GeometryDomainError("No existing knot can be removed without changing the spline domain.");
  return best.index;
}

export function hasSplineFitData(spline: Spline): boolean {
  const { fit, exchange } = spline;
  return Boolean(fit || exchange?.fitPoints.length || exchange?.fitTolerance !== undefined ||
    exchange?.startTangent || exchange?.endTangent);
}

/** Describe facts that a committed or previewed edit actually stops retaining. */
export function splineEditNotice(before: Spline, after: Spline): string | undefined {
  if (before === after) return undefined;
  const notes: string[] = [];
  if (!before.fit && after.fit) notes.push("Converted to a cubic fit with zero tolerance. The shape may have changed.");
  if (!before.fit && !after.fit && before.form !== after.form) {
    if (after.form === "open") notes.push("Removed the trailing spline interval and retained the preceding curve.");
    else if (before.form === "periodic" && after.form === "closed") {
      notes.push("Clamped the endpoints and preserved the full curve.");
    } else notes.push("Rebuilt the closed curve from its current control points and weights. The shape may have changed.");
  }
  if ((before.fit && !after.fit) || (hasSplineFitData(before) && !hasSplineFitData(after))) notes.push("Fit data was removed.");
  if (before.fit && after.fit) {
    if (before.form !== after.form && ((before.fit.startTangent && !after.fit.startTangent) ||
        (before.fit.endTangent && !after.fit.endTangent))) {
      notes.push("Endpoint tangents were cleared.");
    }
    if (before.fit.seamTangent && !after.fit.seamTangent && (before.form !== after.form ||
        !samePoint(before.fit.points[0], after.fit.points[0]))) {
      notes.push("The closure tangent was cleared.");
    }
    if (before.form !== "open" && after.form === "open" &&
        before.fit.kinks?.some(index => index === 0 || index === before.fit!.points.length - 1)) {
      notes.push("Kink markers at the new endpoints were removed.");
    }
  }
  if (before.exchange) {
    if (before.exchange.fitPoints.length && !after.exchange?.fitPoints.length && after.fit) {
      notes.push("Imported fit points were removed.");
    } else if (after.fit && (["fitTolerance", "startTangent", "endTangent"] as const).some(field =>
        before.exchange?.[field] !== undefined && after.exchange?.[field] === undefined)) {
      notes.push("Imported fit constraints were removed.");
    }
    if ((["knotTolerance", "controlTolerance"] as const).some(field =>
        before.exchange?.[field] !== undefined && after.exchange?.[field] === undefined)) {
      notes.push("Imported control or knot tolerance was removed.");
    }
  }
  return notes.length ? notes.join(" ") : undefined;
}

function pruneFit(spline: Spline): SplineEditResult {
  const { fit: _priorFit, exchange, ...core } = spline;
  const removedFitData = hasSplineFitData(spline);
  if (!removedFitData) return { spline, removedFitData: false };
  if (!exchange) return { spline: core, removedFitData };
  const { normalZ, knotTolerance, controlTolerance } = exchange;
  const metadata = normalZ !== undefined || knotTolerance !== undefined || controlTolerance !== undefined
    ? { fitPoints: [], ...(normalZ === undefined ? {} : { normalZ }),
      ...(knotTolerance === undefined ? {} : { knotTolerance }),
      ...(controlTolerance === undefined ? {} : { controlTolerance }) }
    : undefined;
  return { spline: { ...core, ...(metadata ? { exchange: metadata } : {}) }, removedFitData };
}

/** Keep exchange facts that still apply after replacing the control or fit definition. */
export function replaceSplineFrame(source: Spline, frame: Spline): Spline {
  const { exchange } = pruneFit(source).spline;
  return exchange ? { ...frame, exchange } : frame;
}

function validateEdit(prior: Spline, result: Spline): Spline {
  try { checkSplineControl(result); }
  catch (error) {
    if (prior.form === "closed" && error instanceof GeometryDomainError && /meet at its endpoints/.test(error.message)) {
      throw new GeometryDomainError("This edit breaks the closed spline seam. Edit its closing controls together in Properties.");
    }
    throw error;
  }
  checkSplineFit(result);
  return result;
}

function reverseSiteOrder(points: readonly Point[], keepSeam: boolean): readonly Point[] {
  if (keepSeam && points.length > 1 && !samePoint(points[0], points.at(-1)!)) {
    return [points[0], ...points.slice(1).reverse()];
  }
  return [...points].reverse();
}

function reverseTangents<T extends Pick<SplineExchange, "startTangent" | "endTangent">>(value: T) {
  const { startTangent, endTangent, ...remaining } = value;
  return { ...remaining, ...(endTangent ? { startTangent: negate(endTangent) } : {}),
    ...(startTangent ? { endTangent: negate(startTangent) } : {}) };
}

function reverseSpline(spline: Spline): Spline {
  const [start, end] = splineDomain(spline);
  const center = lattice(start) + lattice(end);
  const sourceKnots = [...spline.knots].reverse();
  const knots = sourceKnots.map(knot => roundLatticeRatio(center - lattice(knot), 1n));
  for (let i = 1; i < knots.length; i++) {
    const source = lattice(sourceKnots[i - 1]) - lattice(sourceKnots[i]);
    const target = lattice(knots[i]) - lattice(knots[i - 1]);
    if (source !== 0n && (target <= 0n || abs(target - source) * (1n << 26n) > source)) {
      throw new GeometryDomainError(precision);
    }
  }
  const { controlPoints, weights, degree, form } = spline;
  const count = controlPoints.length;
  const order = controlPoints.map((_, i) => form === "periodic"
    ? ((degree - 1 - i) % count + count) % count : count - 1 - i);
  const keepSeam = form !== "open";
  const sites = spline.fit ? ownedFitSites(spline, spline.fit) : undefined;
  return {
    ...spline, knots, controlPoints: order.map(i => controlPoints[i]), weights: order.map(i => weights[i]),
    ...(spline.fit ? { fit: { ...reverseTangents(spline.fit), points: reverseSiteOrder(spline.fit.points, keepSeam),
      ...(spline.fit.seamTangent ? { seamTangent: negate(spline.fit.seamTangent) } : {}),
      ...(spline.fit.kinks ? { kinks: spline.fit.kinks.map(i => keepSeam
        ? (spline.fit!.points.length - i) % spline.fit!.points.length : spline.fit!.points.length - 1 - i).sort((a, b) => a - b) } : {}),
      ...(sites ? { sites: [
        ...(keepSeam ? [start] : []),
        ...(keepSeam ? sites.slice(1) : sites).toReversed()
          .map(site => roundLatticeRatio(center - lattice(site), 1n)),
      ] } : {}),
    } } : {}),
    ...(spline.exchange ? { exchange: { ...reverseTangents(spline.exchange),
      fitPoints: reverseSiteOrder(spline.exchange.fitPoints, keepSeam) } } : {}),
  };
}

function clampedClosed(spline: Spline): boolean {
  const { degree, knots, controlPoints } = spline;
  const [start, end] = splineDomain(spline);
  return spline.form === "closed" && knots[0] === start && knots[degree] === start &&
    knots[controlPoints.length] === end && knots.at(-1) === end &&
    samePoint(controlPoints[0], controlPoints.at(-1)!);
}

function insertSplineKnot(spline: Spline, parameter: number): Spline {
  const [start, end] = splineDomain(spline);
  if (!Number.isFinite(parameter) || parameter < start || parameter > end) {
    throw new GeometryDomainError("Choose a finite refinement knot in the original spline domain.");
  }
  const knot = spline.form === "periodic" && parameter === end ? start : parameter;
  const multiplicity = spline.knots.filter(value => value === knot).length;
  if (multiplicity >= spline.degree + 1) throw new GeometryDomainError("The refinement knot already has maximum multiplicity.");
  return refineSplineKnot(spline, knot, sortedInsert(spline.knots, knot));
}

function elevateSpline(spline: Spline, degree: number): Spline {
  if (!Number.isInteger(degree) || degree < spline.degree || degree > 25) {
    throw new GeometryDomainError("Choose a spline degree at least the current degree and at most 25.");
  }
  if (degree === spline.degree) return spline;
  const [start, end] = splineDomain(spline);
  const increment = degree - spline.degree;
  const knots: number[] = [];
  for (const [i, knot] of spline.knots.entries()) {
    knots.push(knot);
    if ((i === 0 || spline.knots[i - 1] !== knot) && knot >= start &&
        (spline.form === "periodic" ? knot < end : knot <= end)) {
      knots.push(...Array<number>(increment).fill(knot));
    }
  }
  return reexpressSpline(spline, degree, knots);
}

function fitSite(spline: Spline, fraction: number): number {
  const [start, end] = splineDomain(spline);
  return roundLatticeRatio(lattice(start) * lattice(1) + (lattice(end) - lattice(start)) * lattice(fraction), lattice(1));
}

function ownedFitSites(spline: Spline, fit: SplineFit): readonly number[] {
  return fit.sites ?? fitParameters(fit, spline.form).slice(0, fit.points.length).map(value => fitSite(spline, value));
}

function conversionSites(spline: Spline): readonly Point[] {
  const [start, end] = splineDomain(spline);
  const spans = splineSpans(spline);
  if (spans.some(span => span.breakBefore &&
      !samePoint(splinePoint(spline, span.start, "left"), splinePoint(spline, span.start, "right")))) {
    throw new GeometryDomainError("A disconnected control spline cannot convert to one fit spline.");
  }
  const sites = new Set([start, end]);
  for (const span of spans) {
    sites.add(span.start);
    sites.add(span.end);
    const midpoint = roundLatticeRatio(lattice(span.start) + lattice(span.end), 2n);
    if (midpoint <= span.start || midpoint >= span.end) {
      throw new GeometryDomainError("A source spline interval has no representable interior fit sample.");
    }
    sites.add(midpoint);
  }
  for (const [i] of spline.controlPoints.entries()) {
    const site = roundLatticeRatio(greville(spline, i), BigInt(spline.degree));
    if (site > start && site < end) sites.add(site);
  }
  const ordered = [...sites].sort((a, b) => a - b);
  if (spline.form !== "open") ordered.pop();
  const coincident = (point: Point, a: number, b: number) => spans.every(span =>
    span.end <= a || span.start >= b || Array.from({ length: spline.degree + 1 }, (_, index) =>
      spline.controlPoints[(span.index - spline.degree + index) % spline.controlPoints.length]).every(p => samePoint(p, point)));
  const points: Point[] = [];
  for (const [i, site] of ordered.entries()) {
    const point = splinePoint(spline, site);
    const previous = points.at(-1);
    if (previous && samePoint(previous, point)) {
      if (!coincident(point, ordered[i - 1], site)) {
        throw new GeometryDomainError("Coincident samples hide a nonconstant source interval. Refine the control spline before converting.");
      }
    } else points.push(point);
  }
  if (spline.form !== "open" && points.length > 1 && samePoint(points[0], points.at(-1)!)) {
    if (!coincident(points[0], ordered.at(-1)!, end)) throw new GeometryDomainError("Coincident samples hide a nonconstant closure interval.");
    points.pop();
  }
  return points;
}

export function independentFitExchange(spline: Spline): Pick<Spline, "exchange"> {
  return spline.exchange?.normalZ === undefined ? {} : { exchange: { fitPoints: [], normalZ: spline.exchange.normalZ } };
}

/** Deliberate refit from authored data; prior parameter sites describe the old geometry. */
export function rebuildSplineFit(spline: Spline, fit: SplineFit, form = spline.form): SplineEditResult {
  return {
    spline: { ...createFitSpline(fit, form), ...independentFitExchange(spline) },
    removedFitData: Boolean(spline.exchange?.fitPoints.length || spline.exchange?.fitTolerance !== undefined ||
      spline.exchange?.startTangent || spline.exchange?.endTangent),
  };
}

function planFitEdit(spline: Spline, operation: SplineFitEdit): SplineEditResult {
  const rebuild = (fit: SplineFit, form = spline.form) => rebuildSplineFit(spline, fit, form);
  if (operation.kind === "convert-fit") {
    if (spline.fit) throw new GeometryDomainError("The spline already has an authored fit definition.");
    return rebuild({ points: conversionSites(spline), parameterization: operation.parameterization ?? "chord", tolerance: 0 });
  }
  const fit = spline.fit;
  if (!fit) throw new GeometryDomainError("Convert this control spline to an authored fit before editing fit data.");
  const count = fit.points.length;
  const { sites: _sites, ...authored } = fit;
  const indexOf = (index: number, insertion = false) => {
    if (!Number.isInteger(index) || index < 1 || index > count + (insertion ? 1 : 0)) {
      throw new GeometryDomainError("Choose a valid fit point number.");
    }
    return index - 1;
  };
  const unchanged = { spline, removedFitData: false };
  const closed = spline.form !== "open";
  const sites = () => ownedFitSites(spline, fit);
  if (operation.kind === "open-fit") {
    if (!closed) return unchanged;
    const retained = sites();
    const { seamTangent: _seam, startTangent: _start, endTangent: _end, kinks, ...remaining } = authored;
    const result = { ...splineSubcurve(spline, retained[0], retained.at(-1)!), ...independentFitExchange(spline),
      fit: { ...remaining, sites: retained, ...(kinks ? { kinks: kinks.filter(i => i > 0 && i < count - 1) } : {}) } };
    return { spline: validateEdit(spline, result),
      removedFitData: Boolean(spline.exchange?.fitPoints.length || spline.exchange?.fitTolerance !== undefined ||
        spline.exchange?.startTangent || spline.exchange?.endTangent) };
  }
  if (operation.kind === "close-fit") {
    if (closed) return unchanged;
    const repeated = samePoint(fit.points[0], fit.points.at(-1)!);
    const { startTangent: _start, endTangent: _end, ...remaining } = authored;
    return rebuild({ ...remaining, points: repeated ? fit.points.slice(0, -1) : fit.points }, operation.form ?? "periodic");
  }
  if (operation.kind === "fit-options") {
    const { kind: _kind, ...options } = operation;
    const next = { ...authored };
    for (const field of ["startTangent", "endTangent", "seamTangent"] as const) {
      if (options[field] === null) delete next[field];
      else if (options[field]) next[field] = options[field]!;
    }
    next.parameterization = options.parameterization ?? next.parameterization;
    next.tolerance = options.tolerance ?? next.tolerance;
    if (next.parameterization === fit.parameterization && next.tolerance === fit.tolerance &&
        (["startTangent", "endTangent", "seamTangent"] as const).every(field =>
          next[field] === fit[field] || (next[field] && fit[field] && samePoint(next[field]!, fit[field]!)))) return unchanged;
    return rebuild(next);
  }
  const points = [...fit.points];
  let kinks = [...(fit.kinks ?? [])];
  const insertion = (index: number, point: Point) => {
    points.splice(index, 0, point);
    kinks = kinks.map(site => site >= index ? site + 1 : site);
  };
  if (operation.kind === "kink-fit") {
    let index: number;
    if ("index" in operation) index = indexOf(operation.index);
    else {
      const [start, end] = splineDomain(spline);
      const parameter = closed && operation.parameter === end ? start : operation.parameter;
      if (!Number.isFinite(parameter) || parameter < start || parameter > end) throw new GeometryDomainError("Choose a kink in the original spline domain.");
      const current = sites();
      index = current.indexOf(parameter);
      if (index < 0) {
        index = current.findIndex(site => site > parameter);
        if (index < 0) index = count;
        insertion(index, splinePoint(spline, parameter));
      }
    }
    if (kinks.includes(index)) return unchanged;
    kinks.push(index);
  } else if (operation.kind === "add-fit") {
    const index = indexOf(operation.index, true);
    insertion(closed && index === 0 ? count : index, operation.point);
  } else if (operation.kind === "move-fit") {
    const index = indexOf(operation.index);
    if (samePoint(points[index], operation.point)) return unchanged;
    points[index] = operation.point;
  } else {
    const index = indexOf(operation.index);
    points.splice(index, 1);
    if (closed && index === 0) delete authored.seamTangent;
    kinks = kinks.filter(site => site !== index).map(site => site > index ? site - 1 : site);
  }
  if (!closed) kinks = kinks.filter(i => i > 0 && i < points.length - 1);
  if (!closed && operation.kind === "kink-fit" && kinks.length === (fit.kinks?.length ?? 0)) {
    throw new GeometryDomainError("Choose an interior fit point for a kink.");
  }
  return rebuild({ ...authored, points, kinks: kinks.sort((a, b) => a - b) });
}

/** Keep the active interior knot identities and make the cyclic seam simple. */
function periodicControlKnots(spline: Spline, start: number, end: number): readonly number[] {
  const knots = [start, ...spline.knots.filter(knot => knot > start && knot < end), end];
  while (knots.length < spline.controlPoints.length + 1) {
    let chosen: { index: number; span: bigint; midpoint: number } | undefined;
    for (let i = 1; i < knots.length; i++) {
      const a = lattice(knots[i - 1]);
      const b = lattice(knots[i]);
      const span = b - a;
      if (span <= (chosen?.span ?? 0n)) continue;
      const midpoint = roundLatticeRatio(a + b, 2n);
      if (midpoint > knots[i - 1] && midpoint < knots[i]) chosen = { index: i, span, midpoint };
    }
    if (!chosen) throw new GeometryDomainError("The original spline domain cannot hold the additional periodic knots at available precision.");
    knots.splice(chosen.index, 0, chosen.midpoint);
  }
  return knots;
}

function planControlFormEdit(spline: Spline, operation: SplineControlFormEdit): SplineEditResult {
  if (spline.fit) throw new GeometryDomainError("Use the fit form edits on an authored fit spline.");
  const [start, end] = splineDomain(spline);
  const unchanged = { spline, removedFitData: false };
  const validate = (result: Spline, preserveExchange = false): SplineEditResult => ({
    spline: validateEdit(spline, { ...result, ...(preserveExchange
      ? (spline.exchange ? { exchange: spline.exchange } : {}) : independentFitExchange(spline)) }),
    removedFitData: !preserveExchange && hasSplineFitData(spline),
  });
  const clampClosed = (source: Spline): Spline => ({
    ...splineSubcurve(source, start, end), form: "closed",
  });
  if (operation.kind === "open-control") {
    if (spline.form === "open") return unchanged;
    const lastSpanStart = splineSpans(spline).at(-1)!.start;
    // A single closed span has no separate closing knot. Use the penultimate
    // Greville site of that span's fully clamped frame.
    const degree = BigInt(spline.degree);
    const defaultEnd = lastSpanStart > start ? lastSpanStart
      : roundLatticeRatio(lattice(start) + (degree - 1n) * lattice(end), degree);
    const retainedEnd = operation.end ?? defaultEnd;
    if (!Number.isFinite(retainedEnd) || !(retainedEnd > start && retainedEnd < end)) {
      throw new GeometryDomainError("Choose an interior original-domain end parameter to open this control spline.");
    }
    return validate(splineSubcurve(spline, start, retainedEnd));
  }
  if (operation.kind === "nonperiodic-control") {
    if (spline.form !== "periodic") return unchanged;
    return validate(clampClosed(spline), true);
  }
  const target = operation.kind === "close-control" ? operation.form ?? "periodic" : "periodic";
  if (target !== "closed" && target !== "periodic") throw new GeometryDomainError("Choose periodic or nonperiodic closure.");
  if (target === spline.form) return unchanged;
  if (spline.form === "periodic") return validate(clampClosed(spline), true);
  const turn = createControlSpline(spline.controlPoints, spline.degree, {
    form: "periodic",
    weights: spline.weights,
    knots: periodicControlKnots(spline, start, end),
  });
  return validate(target === "closed" ? clampClosed(turn) : turn);
}

export function planSplineEdit(spline: Spline, operation: SplineEdit): SplineEditResult {
  switch (operation.kind) {
    case "open-control": case "close-control": case "periodic-control": case "nonperiodic-control":
      return planControlFormEdit(spline, operation);
    case "add-fit": case "move-fit": case "delete-fit": case "fit-options":
    case "kink-fit": case "open-fit": case "close-fit": case "convert-fit":
      return planFitEdit(spline, operation);
  }
  if (operation.kind === "purge-fit") return pruneFit(spline);
  if (operation.kind === "reverse") return { spline: validateEdit(spline, reverseSpline(spline)), removedFitData: false };
  if (operation.kind === "insert-knot" || operation.kind === "elevate") {
    const result = operation.kind === "insert-knot" ? insertSplineKnot(spline, operation.parameter) : elevateSpline(spline, operation.degree);
    return { spline: result === spline ? spline : validateEdit(spline, result), removedFitData: false };
  }

  const controlPoints = [...spline.controlPoints];
  const weights = [...spline.weights];
  let knots = spline.knots;
  if (operation.kind === "add-control") {
    const index = controlIndex(spline, operation.after);
    if (index === controlPoints.length - 1 && spline.form !== "periodic") {
      throw new GeometryDomainError("Choose the first of two adjoining control vertices.");
    }
    const knot = operation.knot ?? defaultInsertion(spline, index);
    const [start, end] = splineDomain(spline);
    if (!Number.isFinite(knot) || !(knot > start && knot < end)) {
      throw new GeometryDomainError("Enter a finite interior knot in the original spline domain.");
    }
    knots = sortedInsert(knots, knot);
    controlPoints.splice(index + 1, 0, operation.point);
    weights.splice(index + 1, 0, operation.weight ?? 1);
  } else {
    const index = controlIndex(spline, operation.index);
    if (operation.kind === "move-control") {
      if (samePoint(controlPoints[index], operation.point)) return { spline, removedFitData: false };
      const coupled = clampedClosed(spline) && (index === 0 || index === controlPoints.length - 1);
      controlPoints[index] = operation.point;
      if (coupled) controlPoints[index === 0 ? controlPoints.length - 1 : 0] = operation.point;
    } else if (operation.kind === "weight") {
      if (weights[index] === operation.weight) return { spline, removedFitData: false };
      weights[index] = operation.weight;
    } else {
      const removed = selectedKnotToDelete(spline, index, operation.knotIndex);
      knots = spline.knots.filter((_, i) => i !== removed);
      controlPoints.splice(index, 1);
      weights.splice(index, 1);
    }
  }
  const purged = pruneFit(spline);
  const edited = validateEdit(spline, { ...purged.spline, controlPoints, weights, knots });
  return { spline: edited, removedFitData: purged.removedFitData };
}
