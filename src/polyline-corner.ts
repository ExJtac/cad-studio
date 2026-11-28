import { difference, dot, GeometryDomainError, lineFrame, orientation, roundoff } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { cornerSizes, cornerPrecision, linkedCornerGeometry, type CornerOperation } from "./line-corner.ts";
import { polylineSegments, type Polyline, type PolylineVertex } from "./polyline.ts";

export type PolylineCornerSelection = number | "all";
type Join = Extract<Shape, { kind: "line" | "arc" }>;
type Candidate = Readonly<{ incoming: Point; outgoing: Point; bulge: number; join: Join }>;

export function polylineCornerGeometry(
  polyline: Polyline, operation: CornerOperation, selection: PolylineCornerSelection, trim = true,
) {
  const count = polyline.vertices.length;
  if (selection !== "all" && (!Number.isSafeInteger(selection) || selection < 1 || selection > count)) {
    throw new Error("Choose an existing one-based polyline vertex or All.");
  }
  const sizes = cornerSizes(operation);
  const segments = polylineSegments(polyline);
  const candidates = new Map<number, Candidate>();
  const skips = new Map<number, string>();
  const requested = selection === "all"
    ? polyline.vertices.map((_, index) => index).filter(index => polyline.closed || (index > 0 && index < count - 1))
    : [selection - 1];
  for (const index of requested) {
    const before = segments[(index + count - 1) % count];
    const after = segments[index];
    if (!before || !after) {
      skips.set(index, "Open polyline endpoint.");
      continue;
    }
    if (before.kind !== "line" || after.kind !== "line") {
      skips.set(index, "Both adjoining segments must be straight.");
      continue;
    }
    if (sizes[0] === 0 && sizes[1] === 0) continue;
    try {
      const result = linkedCornerGeometry(before, after, operation, sizes);
      if (!result.join) continue;
      const turn = orientation(before.start, before.end, after.end);
      const bulge = result.join.kind === "arc" ? turn * Math.tan(result.join.sweepAngle * Math.PI / 720) : 0;
      const incoming = result.first.end;
      const outgoing = result.second.start;
      if (trim && result.join.kind === "arc") {
        const [segment] = polylineSegments({
          kind: "polyline", vertices: [{ point: incoming, bulge }, { point: outgoing, bulge: 0 }], closed: false,
        });
        if (segment.kind !== "arc" || Math.abs(segment.arc.radius / result.join.radius - 1) > cornerPrecision) {
          throw new GeometryDomainError("The polyline fillet cannot retain the requested radius at these coordinates. Move it nearer the origin or use a representable size.");
        }
      }
      candidates.set(index, { incoming, outgoing, bulge, join: result.join });
    } catch (error) {
      if (!(error instanceof GeometryDomainError)) throw error;
      skips.set(index, error.message);
    }
  }

  // Test every conflict against the original candidate set before discarding any.
  if (trim) for (const [index, segment] of segments.entries()) {
    const next = (index + 1) % count;
    const left = candidates.get(index);
    const right = candidates.get(next);
    if (!left || !right) continue;
    const { axis, length } = lineFrame(segment);
    if (dot(difference(right.incoming, left.outgoing), axis) <= length * roundoff) {
      const reason = "Adjacent corner setbacks touch or overlap. Use a smaller size or edit one vertex.";
      skips.set(index, reason);
      skips.set(next, reason);
    }
  }
  for (const index of skips.keys()) candidates.delete(index);
  const joins = trim ? [] : [...candidates.values()].map(candidate => candidate.join);
  const vertices: readonly PolylineVertex[] = trim && candidates.size
    ? polyline.vertices.flatMap((vertex, index) => {
      const candidate = candidates.get(index);
      return candidate ? [{ point: candidate.incoming, bulge: candidate.bulge }, { point: candidate.outgoing, bulge: 0 }] : [vertex];
    })
    : polyline.vertices;
  return {
    polyline: vertices === polyline.vertices ? polyline : { ...polyline, vertices },
    joins,
    applied: [...candidates.keys()].map(index => index + 1),
    skipped: [...skips].sort(([a], [b]) => a - b).map(([index, reason]) => ({ vertex: index + 1, reason })),
  };
}
