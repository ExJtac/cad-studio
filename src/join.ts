import type { PolylineWidth } from "./polyline-width.ts";
import { coordinateStep, GeometryDomainError, lattice, orientation, roundLatticeRatio, roundoff } from "./analytic.ts";
import type { Entity, Point, Shape } from "./cad.ts";
import { ellipseMinorAxis, ellipsePointAt, fullTurn, isFullEllipse, type Ellipse } from "./ellipse.ts";
import { arcEndAngle, arcEndpoints, samePoint, type Arc } from "./geometry.ts";
import { assembleNativeSpline, DisconnectedSplineJoinError, nativeSplineJoinEndpoints, type SplineJoinInterval, type SplineJoinMember } from "./join-spline.ts";
import type { Spline } from "./spline.ts";
import { standaloneArcBulge, type Polyline, type PolylineVertex } from "./polyline.ts";

type Line = Extract<Shape, { kind: "line" }>;
type OpenComponent = SplineJoinMember["source"];
type Skip = Readonly<{ id: string; reason: string }>;
type DormantBulge = Readonly<{ id: string; bulge: number }>;
type DormantWidth = Readonly<{ id: string; width: PolylineWidth }>;
type ActiveWidth = Readonly<{ id: string; widths: readonly { segment: number; width: PolylineWidth }[] }>;
type SplineLoss = ReturnType<typeof assembleNativeSpline>["lostSplineData"][number];
type NormalConflict = ReturnType<typeof assembleNativeSpline>["planeNormalConflict"][number];
type JoinPlan = Readonly<{
  shape: Shape; consumedIds: readonly string[]; skipped: readonly Skip[];
  lostDormantBulges: readonly DormantBulge[]; lostDormantWidths: readonly DormantWidth[];
  intervals?: readonly SplineJoinInterval[];
  lostActiveWidths?: readonly ActiveWidth[];
  lostSplineData?: readonly SplineLoss[];
  planeNormalConflict?: readonly NormalConflict[];
}>;
const curvePrecision = Math.sqrt(Number.EPSILON);

export function joinGeometry(source: Entity, candidates: readonly Entity[], close = false): JoinPlan {
  if (close) {
    if (candidates.length) throw new Error("Close requires one source arc or elliptical arc.");
    if (source.kind === "ellipse" && !isFullEllipse(source)) {
      return { shape: { ...source, startParameter: 0, sweepParameter: fullTurn }, consumedIds: [], skipped: [],
        lostDormantBulges: [], lostDormantWidths: [] };
    }
    if (source.kind !== "arc") throw new Error("Close requires one source arc or elliptical arc.");
    return { shape: { kind: "circle", center: source.center, radius: source.radius }, consumedIds: [], skipped: [], lostDormantBulges: [], lostDormantWidths: [] };
  }
  if (source.kind === "spline") {
    if (source.form !== "open") throw new Error("Choose an open source spline.");
    return joinSpline(source, candidates);
  }
  if (source.kind === "polyline") {
    if (source.closed) throw new Error("Choose an open source polyline.");
    return joinPolyline(source, candidates);
  }
  if (source.kind === "ellipse" && isFullEllipse(source)) throw new Error("Choose an open elliptical arc as the Join source.");
  if (source.kind !== "line" && source.kind !== "arc" && source.kind !== "ellipse") {
    throw new Error("Choose a line, arc, elliptical arc, open polyline or open spline as the Join source.");
  }
  const consumedIds: string[] = [];
  const skipped: Skip[] = [];
  const shape = source.kind === "line"
    ? joinLines(source, candidates, consumedIds, skipped)
    : source.kind === "arc" ? joinArcs(source, candidates, consumedIds, skipped)
      : joinEllipticalArcs(source, candidates, consumedIds, skipped);
  return { shape, consumedIds, skipped, lostDormantBulges: [], lostDormantWidths: [] };
}

function joinLines(source: Line, candidates: readonly Entity[], consumed: string[], skips: Skip[]): Line {
  const axis = Math.abs(source.end.x - source.start.x) >= Math.abs(source.end.y - source.start.y) ? "x" : "y";
  const direction = source.end[axis] >= source.start[axis] ? 1 : -1;
  let { start, end } = source;
  for (const item of candidates) {
    if (item.kind !== "line" || orientation(source.start, source.end, item.start) ||
        orientation(source.start, source.end, item.end)) {
      skips.push({ id: item.id, reason: "A line source only joins collinear lines." });
      continue;
    }
    for (const point of [item.start, item.end]) {
      if (direction * point[axis] < direction * start[axis]) start = point;
      if (direction * point[axis] > direction * end[axis]) end = point;
    }
    consumed.push(item.id);
  }
  return { kind: "line", start, end };
}

function joinArcs(source: Arc, candidates: readonly Entity[], consumed: string[], skips: Skip[]): Arc {
  let { sweepAngle } = source;
  for (const item of candidates) {
    if (item.kind !== "arc" || item.radius !== source.radius || !samePoint(item.center, source.center)) {
      skips.push({ id: item.id, reason: "An arc source only joins arcs with the same center and radius." });
      continue;
    }
    const fromStart = item.startAngle >= source.startAngle ? item.startAngle - source.startAngle :
      (360 - source.startAngle) + item.startAngle;
    const end = fromStart + item.sweepAngle;
    const extended = { ...source, sweepAngle: end };
    if (end >= 360 || arcEndAngle(extended) === source.startAngle) {
      skips.push({ id: item.id, reason: "This arc cannot fit a partial counterclockwise sweep from the source start. Use Join Close for a circle." });
      continue;
    }
    sweepAngle = Math.max(sweepAngle, end);
    consumed.push(item.id);
  }
  return { kind: "arc", center: source.center, radius: source.radius, startAngle: source.startAngle, sweepAngle };
}

function ellipseSupportRotation(source: Ellipse, candidate: Ellipse): number | undefined {
  if (source.ratio !== candidate.ratio || !samePoint(source.center, candidate.center)) return;
  const a = source.majorAxis;
  const b = candidate.majorAxis;
  if (samePoint(a, b)) return 0;
  if (a.x === -b.x && a.y === -b.y) return Math.PI;
  if (source.ratio !== 1) return;
  const x = lattice(a.x), y = lattice(a.y), u = lattice(b.x), v = lattice(b.y);
  const length = x * x + y * y;
  if (length !== u * u + v * v) return;
  const scale = lattice(1);
  return Math.atan2(roundLatticeRatio((x * v - y * u) * scale, length),
    roundLatticeRatio((x * u + y * v) * scale, length));
}

function joinEllipticalArcs(source: Ellipse, candidates: readonly Entity[], consumed: string[], skips: Skip[]): Ellipse {
  const turn = lattice(fullTurn);
  const start = lattice(source.startParameter);
  let sweep = lattice(source.sweepParameter);
  for (const item of candidates) {
    const rotation = item.kind === "ellipse" ? ellipseSupportRotation(source, item) : undefined;
    if (item.kind !== "ellipse" || isFullEllipse(item) || rotation === undefined) {
      skips.push({ id: item.id, reason: "An elliptical arc source only joins open arcs on the same ellipse axes and center." });
      continue;
    }
    const raw = lattice(item.startParameter) + lattice(rotation) - start;
    const end = ((raw % turn) + turn) % turn + lattice(item.sweepParameter);
    if (end >= turn || roundLatticeRatio(end, 1n) >= fullTurn) {
      skips.push({ id: item.id, reason: "This elliptical arc cannot fit a partial counterclockwise sweep from the source start. Use Join Close for a full ellipse." });
      continue;
    }
    if (end > sweep) sweep = end;
    consumed.push(item.id);
  }
  return { ...source, sweepParameter: roundLatticeRatio(sweep, 1n) };
}

type End = Readonly<{ component: OpenComponent; side: 0 | 1; point: Point; errorX: number; errorY: number }>;
type Component = Readonly<{ start: End; end: End }>;
type Traversal = Readonly<{ entry: End; exit: End }>;

function componentEnds(component: OpenComponent): Component {
  const [start, end] = component.kind === "arc" ? arcEndpoints(component) :
    component.kind === "ellipse" ? [ellipsePointAt(component, 0), ellipsePointAt(component, 1)] :
    component.kind === "line" ? [component.start, component.end] :
    component.kind === "spline" ? nativeSplineJoinEndpoints(component) :
      [component.vertices[0].point, component.vertices.at(-1)!.point];
  let errorX = 0;
  let errorY = 0;
  if (component.kind === "arc" || component.kind === "ellipse") {
    const cap = Math.hypot(end.x - start.x, end.y - start.y) * curvePrecision;
    const minor = component.kind === "ellipse" ? ellipseMinorAxis(component) : undefined;
    const reachX = component.kind === "arc" ? component.radius : Math.hypot(component.majorAxis.x, minor!.x);
    const reachY = component.kind === "arc" ? component.radius : Math.hypot(component.majorAxis.y, minor!.y);
    errorX = Math.min(cap, roundoff * Math.abs(component.center.x) + roundoff * reachX);
    errorY = Math.min(cap, roundoff * Math.abs(component.center.y) + roundoff * reachY);
  }
  return {
    start: { component, side: 0, point: start, errorX, errorY },
    end: { component, side: 1, point: end, errorX, errorY },
  };
}

function endpointGraph(components: ReadonlyMap<string, Component>, mixedSource = false) {
  const parents = new Map([...components.keys()].map(id => [id, id]));
  const root = (id: string): string => {
    let top = id;
    while (parents.get(top) !== top) top = parents.get(top)!;
    let current = id;
    while (current !== top) {
      const after = parents.get(current)!;
      parents.set(current, top);
      current = after;
    }
    return top;
  };
  const endpoints = [...components.values()].flatMap(({ start, end }) => [start, end]);
  const limits = endpoints.map(endpoint => ({
    endpoint, minX: endpoint.point.x - endpoint.errorX, maxX: endpoint.point.x + endpoint.errorX,
  })).sort((a, b) => a.minX - b.minX);
  const links = new Map<End, End[]>();
  type Limit = typeof limits[number];
  let active: Limit[] = [];
  const add = (end: End, neighbor: End) => {
    const existing = links.get(end);
    if (!existing) links.set(end, [neighbor]);
    else if (existing.length < 2) existing.push(neighbor);
  };
  for (const current of limits) {
    active = active.filter(previous => previous.maxX >= current.minX);
    const a = current.endpoint;
    for (const { endpoint: b } of active) {
      if (a.component === b.component) continue;
      const strict = mixedSource || a.component.kind === "spline" || b.component.kind === "spline" ||
        a.component.kind === "ellipse" || b.component.kind === "ellipse";
      if (strict ? preciseSplineJoint(a, b) :
        Math.abs(a.point.x - b.point.x) <= a.errorX + b.errorX && Math.abs(a.point.y - b.point.y) <= a.errorY + b.errorY) {
        add(a, b);
        add(b, a);
        parents.set(root(b.component.id), root(a.component.id));
      }
    }
    active.push(current);
  }
  return { links, root };
}

function joinPolyline(source: Entity & Polyline, candidates: readonly Entity[]): JoinPlan {
  const starts = componentEnds(source);
  const components = new Map([[source.id, starts]]);
  const skipped: Skip[] = [];
  for (const item of candidates) {
    if (item.kind === "line" || item.kind === "arc" || (item.kind === "polyline" && !item.closed)) {
      components.set(item.id, componentEnds(item));
    } else skipped.push({ id: item.id, reason: "A polyline source joins lines, arcs and open polylines." });
  }
  return assemblePath(source, components, endpointGraph(components).links, skipped);
}

function isOpenComponent(item: Entity): item is OpenComponent {
  return item.kind === "line" || item.kind === "arc" || (item.kind === "polyline" && !item.closed) ||
    (item.kind === "ellipse" && !isFullEllipse(item)) || (item.kind === "spline" && item.form === "open");
}

function admitOpenComponent(item: OpenComponent, components: Map<string, Component>, skipped: Skip[]): void {
  try {
    components.set(item.id, componentEnds(item));
  } catch (error) {
    if (!(error instanceof DisconnectedSplineJoinError)) throw error;
    skipped.push({ id: item.id, reason: error.message });
  }
}

function joinSpline(source: Entity & Spline, candidates: readonly Entity[]): JoinPlan {
  const components = new Map([[source.id, componentEnds(source)]]);
  const skipped: Skip[] = [];
  for (const item of candidates) {
    if (isOpenComponent(item)) admitOpenComponent(item, components, skipped);
    else skipped.push({ id: item.id, reason: "A spline source joins contiguous open planar paths." });
  }
  return assemblePath(source, components, endpointGraph(components, true).links, skipped);
}

function computedConic(end: End): boolean {
  return end.component.kind === "arc" || end.component.kind === "ellipse";
}

function preciseSplineJoint(a: End, b: End): boolean {
  const allowance = (end: End, axis: "x" | "y") => {
    const { component, point, side } = end;
    if (component.kind === "arc") {
      const angle = lattice(component.startAngle) + (side ? lattice(component.sweepAngle) : 0n);
      if (angle % lattice(90) === 0n) return 0;
    } else if (component.kind === "ellipse") {
      const angle = (lattice(component.startParameter) + (side ? lattice(component.sweepParameter) : 0n)) % lattice(fullTurn);
      if ([0, Math.PI / 2, Math.PI, 1.5 * Math.PI].some(value => angle === lattice(value))) return 0;
    } else return 0;
    return Math.min(axis === "x" ? end.errorX : end.errorY, 2 * coordinateStep(point[axis]));
  };
  return (["x", "y"] as const).every(axis => Math.abs(a.point[axis] - b.point[axis]) <= allowance(a, axis) + allowance(b, axis));
}

function splinePath(chain: readonly Traversal[], closed: boolean) {
  const joints = chain.map(({ exit }, i) => {
    const entry = chain[i + 1]?.entry ?? (closed ? chain[0].entry : undefined);
    if (entry && !preciseSplineJoint(exit, entry)) {
      throw new GeometryDomainError("Join cannot prove contact between the mixed spline members. Choose members with matching endpoints.");
    }
    return entry && computedConic(exit) && !computedConic(entry) ? entry.point : exit.point;
  });
  const members = chain.map(({ entry, exit }, i) => ({
    source: entry.component, reversed: entry.side === 1,
    start: joints[i - 1] ?? (closed ? joints.at(-1)! : entry.point),
    end: joints[i],
  }));
  const lostActiveWidths: ActiveWidth[] = [];
  const lostDormantBulges: DormantBulge[] = [];
  const lostDormantWidths: DormantWidth[] = [];
  for (const { source } of members) {
    if (source.kind !== "polyline") continue;
    const widths = source.vertices.slice(0, -1).flatMap((vertex, segment) =>
      vertex.width ? [{ segment, width: vertex.width }] : []);
    if (widths.length) lostActiveWidths.push({ id: source.id, widths });
    const last = source.vertices.at(-1)!;
    if (last.bulge) lostDormantBulges.push({ id: source.id, bulge: last.bulge });
    if (last.width) lostDormantWidths.push({ id: source.id, width: last.width });
  }
  return { ...assembleNativeSpline(members, closed), lostActiveWidths, lostDormantBulges, lostDormantWidths };
}

class AmbiguousJoinPathError extends Error {}

function assemblePath(
  source: OpenComponent, components: ReadonlyMap<string, Component>, links: ReadonlyMap<End, End[]>, skipped: Skip[] = [],
): JoinPlan {
  const starts = components.get(source.id)!;
  const visited = new Set([source.id]);
  function walk(from: End, opposite: End) {
    const traversals: Traversal[] = [];
    let current = from;
    while (true) {
      const peers = links.get(current) ?? [];
      if (peers.length > 1) throw new AmbiguousJoinPathError("The source path has a branch or ambiguous endpoint. Select one continuous path.");
      const [entry] = peers;
      if (!entry) return { traversals, closed: false };
      if ((links.get(entry)?.length ?? 0) > 1) throw new AmbiguousJoinPathError("The source path has a branch or ambiguous endpoint. Select one continuous path.");
      if (entry === opposite) return { traversals, closed: true };
      const id = entry.component.id;
      if (visited.has(id)) throw new AmbiguousJoinPathError("The source path visits the same entity twice. Select one continuous path.");
      visited.add(id);
      const component = components.get(id)!;
      const exit = entry.side === 0 ? component.end : component.start;
      traversals.push({ entry, exit });
      current = exit;
    }
  }
  const forward = walk(starts.end, starts.start);
  const before = forward.closed ? [] : walk(starts.start, starts.end).traversals.reverse().map(({ entry, exit }) => ({ entry: exit, exit: entry }));
  for (const id of components.keys()) {
    if (!visited.has(id)) skipped.push({ id, reason: "The object is disconnected from the source endpoints." });
  }
  const chain = [...before, { entry: starts.start, exit: starts.end }, ...forward.traversals];
  const consumedIds = chain.map(({ entry }) => entry.component.id).filter(id => id !== source.id);
  if (!consumedIds.length) return { shape: source, consumedIds, skipped, lostDormantBulges: [], lostDormantWidths: [] };
  if (chain.some(({ entry }) => entry.component.kind === "spline" || entry.component.kind === "ellipse")) {
    return { ...splinePath(chain, forward.closed), consumedIds, skipped };
  }

  const joints = chain.map(({ exit }, index) => {
    const entry = chain[index + 1]?.entry ?? (forward.closed ? chain[0].entry : undefined);
    return entry && exit.component.kind === "arc" && entry.component.kind !== "arc" ? entry.point : exit.point;
  });
  const vertices: PolylineVertex[] = [];
  const lostDormantBulges: DormantBulge[] = [];
  const lostDormantWidths: DormantWidth[] = [];
  for (const [index, { entry, exit }] of chain.entries()) {
    const item = entry.component;
    if (item.kind === "ellipse" || item.kind === "spline") throw new Error("Unsupported polyline Join component.");
    const initial = joints[index - 1] ?? (forward.closed ? joints.at(-1)! : entry.point);
    const final = joints[index];
    const reversed = entry.side === 1;
    const isOpenTerminal = index === chain.length - 1 && !forward.closed;
    let terminal: PolylineVertex = { point: exit.point, bulge: 0 };
    if (item.kind === "polyline") {
      const last = item.vertices.at(-1)!;
      if (isOpenTerminal && !reversed) terminal = last;
      else {
        if (last.bulge !== 0) lostDormantBulges.push({ id: item.id, bulge: last.bulge });
        if (last.width) lostDormantWidths.push({ id: item.id, width: last.width });
      }
      if (reversed) {
        for (let i = item.vertices.length - 1; i > 0; i--) {
          // Each vertex owns the segment leaving it. After reversal that
          // channel comes from the original predecessor, never the terminal.
          const { bulge, width } = item.vertices[i - 1];
          vertices.push({
            point: item.vertices[i].point, bulge: -bulge || 0,
            ...(width ? { width: { start: width.end, end: width.start } } : {}),
          });
        }
      } else {
        for (const vertex of item.vertices.slice(0, -1)) vertices.push(vertex);
      }
    } else if (item.kind === "arc") {
      vertices.push(arcVertex(item, initial, final, reversed));
    } else {
      vertices.push({ point: initial, bulge: 0 });
    }
    if (isOpenTerminal) vertices.push(terminal);
  }
  return { shape: { kind: "polyline", vertices, closed: forward.closed }, consumedIds, skipped, lostDormantBulges, lostDormantWidths };
}

function arcVertex(arc: Arc & { id: string }, start: Point, end: Point, reversed: boolean): PolylineVertex {
  const bulge = standaloneArcBulge(arc, start, end, reversed);
  if (bulge === undefined) {
    throw new Error(`Join cannot retain the radius and curvature of arc "${arc.id}" at these coordinates. Keep the arc separate or try moving it nearer the origin.`);
  }
  return { point: start, bulge };
}


function supportKey(item: OpenComponent): string | undefined {
  if (item.kind === "arc") return `arc ${item.center.x} ${item.center.y} ${item.radius}`;
  if (item.kind !== "line") return;
  const x = lattice(item.start.x);
  const y = lattice(item.start.y);
  let a = lattice(item.end.y) - y;
  let b = x - lattice(item.end.x);
  let divisor = a < 0n ? -a : a;
  let remainder = b < 0n ? -b : b;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  if (a < 0n || (a === 0n && b < 0n)) divisor = -divisor;
  a /= divisor;
  b /= divisor;
  return `line ${a} ${b} ${a * x + b * y}`;
}

const turnUnits = lattice(360);

function angleDegrees(units: bigint): number {
  // Scale before conversion only when the integer exceeds Number's exponent range.
  return units < (1n << 1023n) ? Number(units) * Number.MIN_VALUE : Number(units >> 64n) * 2 ** -1010;
}

function encloseArcs(arcs: readonly Arc[]): Extract<Shape, { kind: "arc" | "circle" }> {
  const [{ center, radius }] = arcs;
  const intervals = arcs.flatMap(arc => {
    const start = lattice(arc.startAngle);
    const end = start + lattice(arc.sweepAngle);
    return end > turnUnits ? [{ start, end: turnUnits }, { start: 0n, end: end - turnUnits }] : [{ start, end }];
  }).sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  const merged: typeof intervals = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (!previous || interval.start > previous.end) merged.push(interval);
    else if (interval.end > previous.end) previous.end = interval.end;
  }

  let largestGap = 0n;
  let outputStart = 0n;
  for (const [index, interval] of merged.entries()) {
    const next = merged[(index + 1) % merged.length];
    const gap = next.start - interval.end + (index + 1 === merged.length ? turnUnits : 0n);
    if (gap > largestGap || (gap === largestGap && next.start < outputStart)) {
      largestGap = gap;
      outputStart = next.start;
    }
  }
  if (largestGap === 0n) return { kind: "circle", center, radius };

  const startAngle = angleDegrees(outputStart);
  const sweepAngle = angleDegrees(turnUnits - largestGap);
  if (!(sweepAngle > 0 && sweepAngle < 360) || arcEndAngle({ startAngle, sweepAngle, center, radius, kind: "arc" }) === startAngle) {
    throw new Error("Join cannot represent the remaining angular gap as an open arc. Keep the arcs separate.");
  }
  return { kind: "arc", center, radius, startAngle, sweepAngle };
}

export function joinMultipleGeometry(inputs: readonly Entity[]) {
  const components = new Map<string, Component>();
  const order = new Map<string, number>();
  const skipped: Skip[] = [];
  for (const [index, item] of inputs.entries()) {
    order.set(item.id, index);
    if (isOpenComponent(item)) admitOpenComponent(item, components, skipped);
    else skipped.push({ id: item.id, reason: "Multiple Join requires lines, arcs or open planar paths." });
  }
  const graph = endpointGraph(components);
  const connected = new Map<string, OpenComponent[]>();
  for (const [id, item] of components) {
    const representative = graph.root(id);
    const group = connected.get(representative);
    if (group) group.push(item.start.component);
    else connected.set(representative, [item.start.component]);
  }

  const supports = new Map<string, OpenComponent[]>();
  const plans: (JoinPlan & { outputId: string })[] = [];
  for (const group of connected.values()) {
    const [first] = group;
    const support = supportKey(first);
    if (support && group.every(item => supportKey(item) === support)) {
      const eligible = supports.get(support);
      if (eligible) for (const item of group) eligible.push(item);
      else supports.set(support, group);
      continue;
    }
    if (group.length === 1) {
      skipped.push({ id: first.id, reason: "No selected object connects to this path." });
      continue;
    }
    const pathComponents = new Map(group.map(item => [item.id, components.get(item.id)!]));
    try {
      const plan = assemblePath(first, pathComponents, graph.links);
      plans.push({ outputId: first.id, ...plan });
    } catch (error) {
      if (!(error instanceof AmbiguousJoinPathError)) throw error;
      for (const item of group) skipped.push({ id: item.id, reason: "This connected group has a branch or ambiguous endpoint." });
    }
  }
  for (const group of supports.values()) {
    group.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
    const [first, ...others] = group;
    if (!others.length) {
      skipped.push({ id: first.id, reason: "No other selected object shares this support." });
      continue;
    }
    const consumedIds: string[] = [];
    const shape = first.kind === "line" ? joinLines(first, others, consumedIds, skipped) : encloseArcs(group as Arc[]);
    if (first.kind === "arc") for (const item of others) consumedIds.push(item.id);
    plans.push({ outputId: first.id, shape, consumedIds, skipped: [], lostDormantBulges: [], lostDormantWidths: [] });
  }
  plans.sort((a, b) => order.get(a.outputId)! - order.get(b.outputId)!);
  skipped.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return {
    plans, skipped,
    lostDormantBulges: plans.flatMap(plan => plan.lostDormantBulges),
    lostDormantWidths: plans.flatMap(plan => plan.lostDormantWidths),
    ...(plans.some(plan => plan.intervals) ? {
      lostActiveWidths: plans.flatMap(plan => plan.lostActiveWidths ?? []),
      lostSplineData: plans.flatMap(plan => plan.lostSplineData ?? []),
      planeNormalConflict: plans.flatMap(plan => plan.planeNormalConflict ?? []),
    } : {}),
  };
}
