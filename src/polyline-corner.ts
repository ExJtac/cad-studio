import { requireWidthlessPolyline } from "./polyline-width.ts";
import { cross, difference, dot, GeometryDomainError, lineFrame, roundoff } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { samePoint } from "./geometry.ts";
import { cornerGeometry, cornerSizes, cornerPrecision, linkedCornerGeometry, type CornerOperation } from "./line-corner.ts";
import { polylineSegments, type Polyline, type PolylineSegment, type PolylineVertex } from "./polyline.ts";

export type PolylineCornerSelection = number | "all";
type Join = Extract<Shape, { kind: "line" | "arc" }>;
type Candidate = Readonly<{
  start: number; end: number; beforeEdge: number; afterEdge: number;
  incoming: Point; outgoing: Point; bulge: number; join?: Join;
}>;

const previous = (index: number, count: number) => (index + count - 1) % count;
const next = (index: number, count: number) => (index + 1) % count;

export function isRoundedPolylineCorner(segments: readonly PolylineSegment[], index: number, count: number): boolean {
  return segments[index]?.kind === "arc" &&
    segments[previous(index, count)]?.kind === "line" && segments[next(index, count)]?.kind === "line";
}

function roundedCornerAt(segments: readonly PolylineSegment[], index: number, count: number): number | undefined {
  if (isRoundedPolylineCorner(segments, index, count)) return index;
  const before = previous(index, count);
  if (isRoundedPolylineCorner(segments, before, count)) return before;
}

export function roundedCornerAtVertex(polyline: Polyline, index: number): number | undefined {
  return roundedCornerAt(polylineSegments(polyline), index, polyline.vertices.length);
}

export function polylineCornerGeometry(
  polyline: Polyline, operation: CornerOperation, selection: PolylineCornerSelection, trim = true,
) {
  const count = polyline.vertices.length;
  if (selection !== "all" && (!Number.isSafeInteger(selection) || selection < 1 || selection > count)) {
    throw new Error("Choose an existing one-based polyline vertex or All.");
  }
  requireWidthlessPolyline(polyline, "Fillet and Chamfer");
  const sizes = cornerSizes(operation);
  const segments = polylineSegments(polyline);
  const candidates = new Map<number, Candidate>();
  const skips = new Map<number, string>();
  const requested = selection === "all"
    ? polyline.vertices.map((_, index) => index).filter(index => polyline.closed || (index > 0 && index < count - 1))
    : [selection - 1];
  const visited = new Set<number>();
  const zero = sizes[0] === 0 && sizes[1] === 0;
  for (const index of requested) {
    const rounded = operation.kind === "fillet" ? roundedCornerAt(segments, index, count) : undefined;
    const start = rounded ?? index;
    const end = rounded === undefined ? index : next(rounded, count);
    if (visited.has(start)) continue;
    visited.add(start);
    const beforeEdge = previous(start, count);
    const afterEdge = end;
    const before = segments[beforeEdge];
    const after = segments[afterEdge];
    if (!before || !after) {
      skips.set(start, "Open polyline endpoint.");
      continue;
    }
    if (before.kind !== "line" || after.kind !== "line") {
      skips.set(start, operation.kind === "fillet"
        ? "Choose two straight adjoining segments or one arc between straight segments."
        : "Both adjoining segments must be straight.");
      continue;
    }
    if (zero && (rounded === undefined || !trim)) continue;
    try {
      const result = rounded === undefined ? linkedCornerGeometry(before, after, operation, sizes) :
        cornerGeometry(before, after, { endpoint: "start" }, { endpoint: "end" }, operation, true);
      const incoming = result.first.end;
      const outgoing = result.second.start;
      const beforeFrame = lineFrame(before);
      const afterFrame = lineFrame(after);
      if (dot(difference(incoming, before.start), beforeFrame.axis) <= 0 ||
          dot(difference(after.end, outgoing), afterFrame.axis) <= 0) {
        throw new GeometryDomainError("The corner would reverse a straight segment. Choose another radius or vertex.");
      }
      const turn = Math.sign(cross(beforeFrame.axis, afterFrame.axis));
      const bulge = result.join?.kind === "arc" ? turn * Math.tan(result.join.sweepAngle * Math.PI / 720) : 0;
      if (trim && result.join?.kind === "arc") {
        const [segment] = polylineSegments({
          kind: "polyline", vertices: [{ point: incoming, bulge }, { point: outgoing, bulge: 0 }], closed: false,
        });
        if (segment.kind !== "arc" || Math.abs(segment.arc.radius / result.join.radius - 1) > cornerPrecision) {
          throw new GeometryDomainError("The polyline fillet cannot retain the requested radius at these coordinates. Move it nearer the origin or use a representable size.");
        }
      }
      if (trim && rounded !== undefined && result.join?.kind === "arc" &&
          samePoint(incoming, polyline.vertices[start].point) && samePoint(outgoing, polyline.vertices[end].point) &&
          bulge === polyline.vertices[start].bulge) continue;
      candidates.set(start, { start, end, beforeEdge, afterEdge, incoming, outgoing, bulge, join: result.join });
    } catch (error) {
      if (!(error instanceof GeometryDomainError)) throw error;
      skips.set(start, error.message);
    }
  }

  // Compare neighboring original spans on their shared straight edge before removing any candidates.
  if (trim) {
    const incomingAt = new Map([...candidates.values()].map(candidate => [candidate.beforeEdge, candidate]));
    for (const left of candidates.values()) {
      const right = incomingAt.get(left.afterEdge);
      if (!right || right === left) continue;
      const { axis, length } = lineFrame(segments[left.afterEdge]);
      if (dot(difference(right.incoming, left.outgoing), axis) <= length * roundoff) {
        const reason = "Adjacent corner setbacks touch or overlap. Use a smaller size or edit one vertex.";
        skips.set(left.start, reason);
        skips.set(right.start, reason);
      }
    }
  }
  for (const index of skips.keys()) candidates.delete(index);

  const replacements = new Map<number, readonly PolylineVertex[]>();
  if (trim) for (const candidate of candidates.values()) {
    const { start, end, incoming, outgoing, bulge, join } = candidate;
    const entry = { point: incoming, bulge };
    const exit = { point: outgoing, bulge: 0 };
    if (start === end) replacements.set(start, [entry, exit]);
    else {
      replacements.set(start, [entry]);
      replacements.set(end, join ? [exit] : []);
    }
  }
  const vertices = replacements.size
    ? polyline.vertices.flatMap((vertex, index) => replacements.get(index) ?? [vertex])
    : polyline.vertices;
  return {
    polyline: vertices === polyline.vertices ? polyline : { ...polyline, vertices },
    joins: trim ? [] : [...candidates.values()].flatMap(candidate => candidate.join ? [candidate.join] : []),
    applied: [...candidates.keys()].sort((a, b) => a - b).map(index => index + 1),
    skipped: [...skips].sort(([a], [b]) => a - b).map(([index, reason]) => ({ vertex: index + 1, reason })),
  };
}
