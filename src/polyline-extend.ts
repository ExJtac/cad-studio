import { exactDelta, GeometryDomainError, lattice } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { preservesLineSpan } from "./path-slice.ts";
import { compareExtensionCuts, finiteBoundaries, intersectionPrecision, segmentCuts, validateNearestExtensionCut } from "./polyline-intersections.ts";
import { polylineArcFromBulge, polylineSegments, polylineSegmentTangent, type CurvedPolylineSegment, type Polyline } from "./polyline.ts";
import { extendPolylineWidth } from "./polyline-width.ts";

type Endpoint = "start" | "end";
const precision = "Extend cannot retain the terminal segment at this precision. Move it nearer the origin or choose a different boundary.";
const relativePrecision = Math.sqrt(Number.EPSILON);
const unit = lattice(1);

function requireOpen(target: Polyline) {
  if (target.closed) throw new GeometryDomainError("Extend requires an open polyline with terminal endpoints.");
}

export function choosePolylineExtendEndpoint(target: Polyline, pick: Point): Endpoint {
  requireOpen(target);
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new GeometryDomainError("Extend pick coordinates must be finite.");
  const first = exactDelta(pick, target.vertices[0].point);
  const last = exactDelta(pick, target.vertices.at(-1)!.point);
  const fromStart = first.x ** 2n + first.y ** 2n;
  const fromEnd = last.x ** 2n + last.y ** 2n;
  if (fromStart === fromEnd) throw new GeometryDomainError("The pick is equally close to both endpoints. Pick nearer one end.");
  return fromStart < fromEnd ? "start" : "end";
}

function extendedBulge(edge: CurvedPolylineSegment, endpoint: Endpoint, point: Point, advance: number): number {
  const sweep = 4 * Math.atan(Math.abs(edge.bulge));
  const extended = sweep + advance;
  if (!(advance > 0 && extended < 2 * Math.PI)) {
    throw new GeometryDomainError("Extend would make a full circle or cannot resolve the added sweep. Choose a different boundary.");
  }
  // A physically distinct endpoint can add less than one sweep ULP.
  // Preserve its location, then let the resulting circle checks decide.
  const bulge = extended === sweep ? edge.bulge : Math.sign(edge.bulge) * Math.tan(extended / 4);
  let result: CurvedPolylineSegment;
  try {
    result = polylineArcFromBulge(endpoint === "start" ? point : edge.start, endpoint === "end" ? point : edge.end, bulge);
  } catch (error) {
    if (!(error instanceof GeometryDomainError)) throw error;
    throw new GeometryDomainError(precision, { cause: error });
  }
  const fixed = endpoint === "start" ? 1 : 0;
  const a = polylineSegmentTangent(edge, fixed);
  const b = polylineSegmentTangent(result, fixed);
  const aligned = a.x * b.x + a.y * b.y;
  const turn = a.x * b.y - a.y * b.x;
  // The unchanged endpoint, tangent and radius determine the original
  // supporting circle. Scale angular tolerance by the original sweep so a
  // small tangent error cannot erase the curvature of a shallow source.
  const tolerance = lattice(Math.min(1, sweep)) * lattice(relativePrecision);
  if (Math.abs(result.arc.radius / edge.arc.radius - 1) > relativePrecision || aligned <= 0n ||
      (turn < 0n ? -turn : turn) * unit * unit > tolerance * aligned) throw new GeometryDomainError(precision);
  return bulge;
}

export function extendPolyline(target: Polyline, inputs: readonly Shape[], endpoint: Endpoint): Polyline {
  requireOpen(target);
  const edges = polylineSegments(target);
  const index = endpoint === "start" ? 0 : edges.length - 1;
  const edge = edges[index];
  const cuts = finiteBoundaries(inputs).flatMap(boundary => segmentCuts(edge, boundary, endpoint));
  cuts.sort((a, b) => compareExtensionCuts(a, b, endpoint));
  const nearest = cuts[0];
  if (!nearest) {
    throw new GeometryDomainError(edge.kind === "arc"
      ? "No forward boundary intersection extends this endpoint without making a full circle."
      : "No forward boundary intersection extends this endpoint.");
  }
  for (const cut of cuts.slice(1)) validateNearestExtensionCut(nearest, cut, endpoint);
  if (typeof nearest.parameter === "number") throw new GeometryDomainError(intersectionPrecision);
  const moved = endpoint === "start" ? edge.start : edge.end;
  if (edge.kind === "line" && !preservesLineSpan(edge, endpoint === "start" ? 0 : 1, nearest.parameter, moved, nearest.point)) {
    throw new GeometryDomainError(precision);
  }
  const bulge = edge.kind === "line" ? 0 : extendedBulge(edge, endpoint, nearest.point, nearest.advance!);
  const vertices = [...target.vertices];
  const { width: oldWidth, ...vertex } = vertices[index];
  const width = extendPolylineWidth(oldWidth, nearest.parameter, endpoint);
  vertices[index] = { ...vertex, point: endpoint === "start" ? nearest.point : vertex.point, bulge, ...(width ? { width } : {}) };
  if (endpoint === "end") vertices[index + 1] = { ...vertices[index + 1], point: nearest.point };
  return { ...target, vertices };
}
