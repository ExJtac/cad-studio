import { coordinateStep, exactDelta, GeometryDomainError, lattice } from "./analytic.ts";
import type { Point } from "./cad.ts";
import { pointAtEdge, type EdgeParameter } from "./curve-projection.ts";
import { samePoint } from "./geometry.ts";
import { checkParallelOffset, type OffsetPart, type OffsetRun } from "./offset-edges.ts";
import { compareParameters, numericEdgeParameter } from "./path-slice.ts";
import { checkContactOrder, coincidentContactStation, compareContactStations, contactAngularSpan, segmentContacts, segmentDistanceBelow, segmentDistanceCircleContacts, type ContactStation, type OffsetRoundSupport } from "./polyline-intersections.ts";
import { polylineArcFromBulge, polylineArcQuadrants, polylineSegmentTangent, type Polyline, type PolylineSegment, type PolylineVertex } from "./polyline.ts";
import { normalizePolylineWidth, offsetWidthAt } from "./polyline-width.ts";

const unit = lattice(1);
const precision = "Offset cuts are indistinguishable at available coordinate precision. Use a different distance or move the geometry nearer the origin.";

type NodeCut = ContactStation & Readonly<{ point: Point; cornerCircle?: number }>;
type Bounds = Readonly<{ minX: number; maxX: number; minY: number; maxY: number }>;
type RawEdge = Readonly<{ part: OffsetPart; segment: PolylineSegment; cuts: NodeCut[]; bounds: Bounds; ideal?: OffsetRoundSupport }>;
type Piece = Readonly<{ part: OffsetPart; sourceOrder: number }>;

function partSegment(part: OffsetPart): PolylineSegment {
  return part.bulge ? polylineArcFromBulge(part.start, part.end, part.bulge)
    : { kind: "line", start: part.start, end: part.end };
}

function edgeBounds(segment: PolylineSegment): Bounds {
  const points = [segment.start, segment.end];
  if (segment.kind === "arc") points.push(...polylineArcQuadrants(segment).map(({ point }) => point));
  const minX = Math.min(...points.map(point => point.x));
  const maxX = Math.max(...points.map(point => point.x));
  const minY = Math.min(...points.map(point => point.y));
  const maxY = Math.max(...points.map(point => point.y));
  return {
    minX: minX - coordinateStep(minX), maxX: maxX + coordinateStep(maxX),
    minY: minY - coordinateStep(minY), maxY: maxY + coordinateStep(maxY),
  };
}

function distanceBounds(bounds: Bounds, distance: number): Bounds {
  const minX = bounds.minX - distance;
  const maxX = bounds.maxX + distance;
  const minY = bounds.minY - distance;
  const maxY = bounds.maxY + distance;
  return {
    minX: minX - coordinateStep(minX), maxX: maxX + coordinateStep(maxX),
    minY: minY - coordinateStep(minY), maxY: maxY + coordinateStep(maxY),
  };
}

function cornerDistanceBounds(point: Point, distance: number): Bounds {
  return distanceBounds({ minX: point.x, maxX: point.x, minY: point.y, maxY: point.y }, distance);
}

function boxesMeet(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

function compareCoincidentSourceLines(first: OffsetPart, second: OffsetPart, original: readonly PolylineSegment[], distance: number) {
  if (first.provenance.kind !== "parallel" || second.provenance.kind !== "parallel") return;
  const a = original[first.provenance.sourceIndex];
  const b = original[second.provenance.sourceIndex];
  if (a.kind !== "line" || b.kind !== "line") return;
  const along = exactDelta(a.end, a.start);
  const other = exactDelta(b.end, b.start);
  if (along.x * other.y !== along.y * other.x) throw new GeometryDomainError(precision);
  const displacement = exactDelta(b.start, a.start);
  const across = along.x * displacement.y - along.y * displacement.x;
  const aligned = along.x * other.x + along.y * other.y;
  const expected = aligned < 0n ? 2n * lattice(distance) : 0n;
  const length = along.x * along.x + along.y * along.y;
  if (across * across !== expected * expected * length) throw new GeometryDomainError(precision);
}

function registerContacts(raw: readonly RawEdge[], original: readonly PolylineSegment[], distance: number): void {
  const byX = [...raw].sort((a, b) => a.bounds.minX - b.bounds.minX);
  for (const [index, first] of byX.entries()) {
    for (let i = index + 1; i < byX.length && byX[i].bounds.minX <= first.bounds.maxX; i++) {
      const second = byX[i];
      if (!boxesMeet(first.bounds, second.bounds)) continue;
      const intersections = segmentContacts(first.segment, second.segment, "trim", "trim", { first: first.ideal, second: second.ideal });
      if (intersections.kind === "points") {
        for (const { point, first: a, second: b } of intersections.contacts) {
          const firstCorner = first.part.provenance.kind === "gap" && first.part.bulge !== 0 ? first.part.provenance.cornerIndex : undefined;
          const secondCorner = second.part.provenance.kind === "gap" && second.part.bulge !== 0 ? second.part.provenance.cornerIndex : undefined;
          first.cuts.push({ ...a, point, cornerCircle: secondCorner });
          second.cuts.push({ ...b, point, cornerCircle: firstCorner });
        }
      } else {
        const overlap = new Set<string>();
        for (const [target, other] of [[first, second], [second, first]]) {
          for (const point of [other.segment.start, other.segment.end]) {
            const contact = coincidentContactStation(target.segment, point, target.ideal);
            if (contact) {
              target.cuts.push({ ...contact, point });
              overlap.add(pointKey(point));
            }
          }
        }
        if (overlap.size >= 2) compareCoincidentSourceLines(first.part, second.part, original, distance);
      }
    }
  }
}

function cutAtEndpoints(raw: readonly RawEdge[], source: Polyline, distance: number): void {
  // A nearest-source contact can switch between a parallel interior rail
  // and the distance circle of an authored corner or endpoint.
  for (const [index, { point }] of source.vertices.entries()) {
    const bounds = cornerDistanceBounds(point, distance);
    for (const edge of raw) {
      if (!boxesMeet(edge.bounds, bounds)) continue;
      const origin = edge.part.provenance;
      if (origin.kind === "parallel"
        ? index === origin.sourceIndex || index === (origin.sourceIndex + 1) % source.vertices.length
        : index === origin.cornerIndex) continue;
      for (const { point: hit, station } of segmentDistanceCircleContacts(edge.segment, point, distance, edge.ideal)) {
        // A round gap and the clearance circle of its authored corner own
        // the same threshold. Retain the paired raw contact at that node.
        if (edge.cuts.some(cut => cut.cornerCircle === index && compareContactStations(cut, station) === 0 && samePoint(cut.point, hit))) continue;
        edge.cuts.push({ ...station, point: hit, cornerCircle: index });
      }
    }
  }
}

function cutAtRails(raw: readonly RawEdge[], rails: readonly PolylineSegment[]): void {
  for (const rail of rails) {
    const bounds = edgeBounds(rail);
    for (const edge of raw) {
      if (!boxesMeet(edge.bounds, bounds)) continue;
      const contacts = segmentContacts(edge.segment, rail, "trim", "trim", { first: edge.ideal });
      if (contacts.kind === "points") for (const { point, first } of contacts.contacts) edge.cuts.push({ ...first, point });
    }
  }
}

type ClearanceBoundary = Readonly<{ edge: PolylineSegment; bounds: Bounds; index: number }>;

function clearanceBounds(original: readonly PolylineSegment[], distance: number): readonly ClearanceBoundary[] {
  return original.map((edge, index) => ({ edge, index, bounds: distanceBounds(edgeBounds(edge), distance) }))
    .sort((a, b) => a.bounds.minX - b.bounds.minX);
}

function checkClearance(point: Point, source: readonly ClearanceBoundary[], distance: number, owner: OffsetPart["provenance"]): boolean {
  const cell = lattice(coordinateStep(point.x)) + lattice(coordinateStep(point.y));
  const threshold = lattice(distance) - cell;
  for (const { edge, bounds, index } of source) {
    if (bounds.minX > point.x) break;
    if (owner.kind === "parallel" && owner.sourceIndex === index) continue;
    if (point.x > bounds.maxX || point.y < bounds.minY || point.y > bounds.maxY) continue;
    if (segmentDistanceBelow(edge, point, threshold)) return false;
  }
  return true;
}

function gapBelowCorner(point: Point, gap: OffsetRoundSupport, source: Polyline, cornerIndex: number): boolean {
  const direction = exactDelta(point, gap.center);
  const radius = lattice(gap.radius);
  const raySquared = direction.x * direction.x + direction.y * direction.y;
  if (raySquared === 0n) throw new GeometryDomainError(precision);
  return source.vertices.some(({ point: vertex }, index) => {
    if (index === cornerIndex) return false;
    const arm = exactDelta(gap.center, vertex);
    const projection = arm.x * direction.x + arm.y * direction.y;
    if (projection >= 0n) return false;
    const separationSquared = arm.x * arm.x + arm.y * arm.y;
    // The sample lies on the ideal gap circle. Test its distance to each
    // other authored corner without rounding the circle point into the world.
    return separationSquared ** 2n * raySquared < 4n * radius * radius * projection * projection;
  });
}

const fraction = (value: EdgeParameter) => typeof value === "number" ? { numerator: lattice(value), denominator: unit } : value;
function sourceStation(start: EdgeParameter, end: EdgeParameter, parameter: EdgeParameter): EdgeParameter {
  if (compareParameters(parameter, 0) === 0) return start;
  if (compareParameters(parameter, 1) === 0) return end;
  const a = fraction(start);
  const b = fraction(end);
  const t = fraction(parameter);
  return {
    numerator: a.numerator * b.denominator * (t.denominator - t.numerator) +
      b.numerator * a.denominator * t.numerator,
    denominator: a.denominator * b.denominator * t.denominator,
  };
}

function splitPiece(edge: RawEdge, first: NodeCut, last: NodeCut): OffsetPart {
  const origin = edge.part.provenance;
  const whole = compareParameters(first.parameter, 0) === 0 && compareParameters(last.parameter, 1) === 0;
  const angle = contactAngularSpan(first, last);
  const bulge = whole ? edge.part.bulge : edge.part.bulge && (angle === undefined
    ? Math.tan(Math.atan(edge.part.bulge) * (numericEdgeParameter(last.parameter) - numericEdgeParameter(first.parameter)))
    : Math.sign(edge.part.bulge) * Math.tan(angle / 4));
  if (edge.part.bulge && !bulge) throw new GeometryDomainError(precision);
  const provenance = origin.kind === "parallel" ? {
    ...origin, start: sourceStation(origin.start, origin.end, first.parameter), end: sourceStation(origin.start, origin.end, last.parameter),
  } : {
    ...origin, start: first.parameter, end: last.parameter,
  };
  return { start: first.point, end: last.point, bulge, provenance };
}

function scopedCuts(edge: RawEdge): NodeCut[] {
  const result: NodeCut[] = [];
  for (const cut of edge.cuts.sort(compareContactStations)) {
    const previous = result.at(-1);
    if (previous) {
      const order = compareContactStations(previous, cut);
      if (samePoint(previous.point, cut.point)) {
        if (order === 0) continue;
        throw new GeometryDomainError(precision);
      }
      if (order === 0) throw new GeometryDomainError(precision);
      checkContactOrder(previous, cut);
    }
    result.push(cut);
  }
  return result;
}

function widths(part: OffsetPart, source: Polyline): readonly [number, number] {
  const data = part.provenance;
  if (data.kind === "parallel") {
    const width = source.vertices[data.sourceIndex].width;
    return [offsetWidthAt(width, data.start), offsetWidthAt(width, data.end)];
  }
  const prior = source.vertices[(data.cornerIndex - 1 + source.vertices.length) % source.vertices.length].width;
  const next = source.vertices[data.cornerIndex].width;
  const left = offsetWidthAt(prior, data.previous);
  const right = offsetWidthAt(next, data.next);
  const bridge = { start: left, end: right };
  return [offsetWidthAt(bridge, data.start ?? 0), offsetWidthAt(bridge, data.end ?? 1)];
}

const pointKey = (point: Point) => `${point.x},${point.y}`;
const edgeKey = (part: OffsetPart, reversed = false) => reversed
  ? `${pointKey(part.end)};${pointKey(part.start)};${-part.bulge || 0}`
  : `${pointKey(part.start)};${pointKey(part.end)};${part.bulge}`;

function cancelCoincident(pieces: readonly Piece[], source: Polyline): readonly Piece[] {
  const kept = new Map<string, Piece>();
  for (const item of pieces) {
    const key = edgeKey(item.part);
    const reverse = edgeKey(item.part, true);
    if (kept.delete(reverse)) continue;
    const earlier = kept.get(key);
    if (!earlier) kept.set(key, item);
    else {
      const a = widths(earlier.part, source);
      const b = widths(item.part, source);
      if (a[0] !== b[0] || a[1] !== b[1]) {
        throw new GeometryDomainError("Coincident Offset pieces carry different widths. Use a different distance or separate the overlapping source paths.");
      }
    }
  }
  return [...kept.values()];
}

function sourceCrosses(edges: readonly PolylineSegment[]): boolean {
  const bounds = edges.map(edgeBounds);
  const order = bounds.map((_, i) => i).sort((a, b) => bounds[a].minX - bounds[b].minX);
  for (const [position, i] of order.entries()) {
    for (let j = position + 1; j < order.length && bounds[order[j]].minX <= bounds[i].maxX; j++) {
      const other = order[j];
      if (!boxesMeet(bounds[i], bounds[other])) continue;
      const span = Math.abs(i - other);
      if (span === 1 || span === edges.length - 1) continue;
      const hits = segmentContacts(edges[i], edges[other], "trim", "trim");
      if (hits.kind === "points" ? hits.contacts.length > 0 :
        [edges[other].start, edges[other].end].some(point => coincidentContactStation(edges[i], point) !== undefined) ||
        [edges[i].start, edges[i].end].some(point => coincidentContactStation(edges[other], point) !== undefined)) return true;
    }
  }
  return false;
}

function cycleEdges(pieces: readonly Piece[]): readonly Piece[] {
  type Connections = { outgoing: string[]; incoming: string[] };
  const vertices = new Map<string, Connections>();
  const at = (id: string) => {
    let node = vertices.get(id);
    if (!node) { node = { outgoing: [], incoming: [] }; vertices.set(id, node); }
    return node;
  };
  for (const {part} of pieces) {
    const start = pointKey(part.start);
    const end = pointKey(part.end);
    at(start).outgoing.push(end);
    at(end).incoming.push(start);
  }
  // Label strongly connected regions so open stubs and bridges between
  // cycles cannot consume edges of a closed contour during traversal.
  const seen = new Set<string>();
  const order: string[] = [];
  for (const vertex of vertices.keys()) {
    if (seen.has(vertex)) continue;
    const stack = [{ id: vertex, next: 0 }];
    seen.add(vertex);
    while (stack.length) {
      const node = stack.at(-1)!;
      const children = at(node.id).outgoing;
      if (node.next === children.length) {
        order.push(node.id);
        stack.pop();
      } else {
        const child = children[node.next++];
        if (!seen.has(child)) { seen.add(child); stack.push({ id: child, next: 0 }); }
      }
    }
  }
  const regions = new Map<string, string>();
  for (const root of order.reverse()) {
    if (regions.has(root)) continue;
    const stack = [root];
    regions.set(root, root);
    while (stack.length) {
      for (const previous of at(stack.pop()!).incoming) {
        if (!regions.has(previous)) { regions.set(previous, root); stack.push(previous); }
      }
    }
  }
  return pieces.filter(({part}) => regions.get(pointKey(part.start)) === regions.get(pointKey(part.end)));
}

function stitch(pieces: readonly Piece[]): OffsetRun[] {
  const outgoing = new Map<string, Piece[]>();
  const incoming = new Map<string, number>();
  for (const piece of pieces) {
    const start = pointKey(piece.part.start);
    const end = pointKey(piece.part.end);
    const group = outgoing.get(start);
    if (group) group.push(piece);
    else outgoing.set(start, [piece]);
    incoming.set(end, (incoming.get(end) ?? 0) + 1);
  }
  const used = new Set<Piece>();
  const results: OffsetRun[] = [];
  const roots = [...pieces].sort((a, b) =>
    Number(incoming.has(pointKey(a.part.start))) - Number(incoming.has(pointKey(b.part.start))) ||
    a.sourceOrder - b.sourceOrder);
  for (const root of roots) {
    if (used.has(root)) continue;
    const parts: OffsetPart[] = [];
    const first = pointKey(root.part.start);
    let current: Piece | undefined = root;
    let closed = false;
    while (current && !used.has(current)) {
      used.add(current);
      parts.push(current.part);
      const end = pointKey(current.part.end);
      if (end === first) { closed = true; break; }
      const following: Piece[] = (outgoing.get(end) ?? []).filter(item => !used.has(item));
      if (following.length > 1) {
        const continuous = following.filter(item => item.sourceOrder === current!.sourceOrder || item.sourceOrder === current!.sourceOrder + 1);
        if (continuous.length !== 1) throw new GeometryDomainError("Offset has an ambiguous contour junction. Use a different distance or separate the crossing paths.");
        current = continuous[0];
      } else current = following[0];
    }
    if (parts.length) results.push({ parts, closed });
  }
  return results;
}

export function offsetRunShape(run: OffsetRun, source: Polyline): Polyline {
  const vertices: PolylineVertex[] = run.parts.map(part => {
    const [start, end] = widths(part, source);
    const width = normalizePolylineWidth(start, end);
    return { point: part.start, bulge: part.bulge, ...(width ? { width } : {}) };
  });
  if (!run.closed) {
    const final = run.parts.at(-1)!;
    const data = final.provenance;
    const terminal = !source.closed && data.kind === "parallel" && data.sourceIndex === source.vertices.length - 2 &&
      compareParameters(data.end, 1) === 0 ? source.vertices.at(-1)! : { bulge: 0 };
    vertices.push({ ...terminal, point: final.end });
  }
  return { kind: "polyline", closed: run.closed, vertices };
}

function roundSupport(part: OffsetPart, source: Polyline, original: readonly PolylineSegment[], signed: number): OffsetRoundSupport | undefined {
  if (part.provenance.kind !== "gap" || !part.bulge) return;
  const index = part.provenance.cornerIndex;
  const sign = signed > 0 ? 1n : -1n;
  const normal = ({ x, y }: ReturnType<typeof exactDelta>) => ({ x: -sign * y, y: sign * x });
  return {
    center: source.vertices[index].point, radius: Math.abs(signed),
    first: normal(polylineSegmentTangent(original[(index - 1 + original.length) % original.length], 1)),
    last: normal(polylineSegmentTangent(original[index], 0)),
  };
}

export function offsetTopology(
  runs: readonly OffsetRun[], source: Polyline, original: readonly PolylineSegment[],
  rails: readonly PolylineSegment[], signed: number,
): readonly OffsetRun[] {
  const distance = Math.abs(signed);
  const clearance = clearanceBounds(original, distance);
  const raw = runs.flatMap(run => run.parts).map(part => {
    const segment = partSegment(part);
    const ideal = roundSupport(part, source, original, signed);
    const endpoint = (point: Point, parameter: number): NodeCut => ({
      ...coincidentContactStation(segment, point, ideal), point, parameter,
    });
    return {
      part, segment, bounds: ideal ? cornerDistanceBounds(ideal.center, ideal.radius) : edgeBounds(segment), ideal,
      cuts: [endpoint(segment.start, 0), endpoint(segment.end, 1)],
    };
  });
  registerContacts(raw, original, distance);
  cutAtRails(raw, rails);
  cutAtEndpoints(raw, source, distance);
  const pieces = raw.flatMap((edge, sourceOrder): Piece[] => {
    const cuts = scopedCuts(edge);
    return cuts.slice(1).flatMap((last, i) => {
      const first = cuts[i];
      const part = splitPiece(edge, first, last);
      // A reverse station interval can remain in the raw path after an
      // inward offset crosses its own opposite support. It participates
      // in intersections but cannot be a retained forward offset edge.
      if (part.provenance.kind === "parallel" && compareParameters(part.provenance.start, part.provenance.end) >= 0) return [];
      const sample = pointAtEdge(edge.segment, (numericEdgeParameter(first.parameter) + numericEdgeParameter(last.parameter)) / 2);
      if (!checkClearance(sample, clearance, distance, part.provenance)) return [];
      if (edge.ideal && part.provenance.kind === "gap" && gapBelowCorner(sample, edge.ideal, source, part.provenance.cornerIndex)) return [];
      return [{ part, sourceOrder }];
    });
  });
  const visible = cancelCoincident(pieces, source);
  const contours = stitch(source.closed && !sourceCrosses(original) ? cycleEdges(visible) : visible);
  for (const { parts } of contours) for (const part of parts) {
    if (part.provenance.kind === "parallel") {
      checkParallelOffset(original[part.provenance.sourceIndex], partSegment(part), signed);
    }
  }
  return contours;
}
