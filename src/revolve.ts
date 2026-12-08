import { GeometryDomainError } from "./analytic.ts";
import type { Point, Shape } from "./cad.ts";
import { coincidentContactStation, segmentContacts } from "./polyline-intersections.ts";
import { polylineSegments, type PolylineSegment } from "./polyline.ts";

/** A profile or axis the Revolve command cannot sweep. The message is shown to the user as written. */
export class RevolveError extends GeometryDomainError {}

/**
 * The kernel's linear confusion tolerance is 1e-7 model units. A profile point is either on the axis
 * (within `onAxis`, and then moved exactly onto it) or clear of it by at least `minimumFeature`.
 */
export const revolveLimits = Object.freeze({
  onAxis: 1e-9,
  minimumFeature: 1e-6,
  maximumDimension: 1e6,
  minimumAngle: 1e-4,
  maximumEdges: 512,
});

export type RevolveProfileShape = Extract<Shape, { kind: "circle" | "polyline" }>;
export type RevolveEdge =
  | Readonly<{ kind: "line"; start: Point; end: Point }>
  | Readonly<{ kind: "arc"; start: Point; mid: Point; end: Point }>;
export type RevolveProfile =
  | Readonly<{ kind: "loop"; edges: readonly RevolveEdge[] }>
  | Readonly<{ kind: "circle"; center: Point; radius: number }>;

/**
 * A validated sweep. Profile coordinates are drawing coordinates minus `origin`, so the axis passes
 * through (0, 0) along `direction`. The expected measurements come from Pappus's centroid theorems
 * and do not depend on the solid kernel.
 */
export type RevolvePlan = Readonly<{
  origin: Point;
  direction: Point;
  angleDegrees: number;
  profile: RevolveProfile;
  profileArea: number;
  expectedVolume: number;
  expectedSurfaceArea: number;
  /** Greatest distance from the axis to the profile. */
  reach: number;
  /** Extent of the profile measured along the axis. */
  length: number;
}>;

type FramePoint = Readonly<{ s: number; d: number }>;
type Bounds = Readonly<{ minX: number; maxX: number; minY: number; maxY: number }>;

const { onAxis, minimumFeature, maximumDimension, minimumAngle, maximumEdges } = revolveLimits;
const fullTurn = 2 * Math.PI;
const angularSlack = 1e-9;

function finitePoint(point: Point, name: string) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RevolveError(`The ${name} must have finite coordinates.`);
  }
}

/** α − sin α without cancellation for the shallow arcs a small bulge produces. */
function segmentFactor(angle: number) {
  if (angle >= 0.1) return angle - Math.sin(angle);
  const square = angle * angle;
  return angle * square / 6 * (1 - square / 20 * (1 - square / 42));
}

function edgeBounds(edge: PolylineSegment): Bounds {
  if (edge.kind === "arc" && Math.abs(edge.bulge) > 1) {
    const { center, radius } = edge.arc;
    return { minX: center.x - radius, maxX: center.x + radius, minY: center.y - radius, maxY: center.y + radius };
  }
  const reach = edge.kind === "arc" ? Math.abs(edge.bulge) * Math.hypot(edge.end.x - edge.start.x, edge.end.y - edge.start.y) / 2 : 0;
  return {
    minX: Math.min(edge.start.x, edge.end.x) - reach, maxX: Math.max(edge.start.x, edge.end.x) + reach,
    minY: Math.min(edge.start.y, edge.end.y) - reach, maxY: Math.max(edge.start.y, edge.end.y) + reach,
  };
}

function overlapsItself(first: PolylineSegment, second: PolylineSegment): boolean {
  if (first.kind === "line" && second.kind === "line") {
    return (first.end.x - first.start.x) * (second.end.x - second.start.x) +
      (first.end.y - first.start.y) * (second.end.y - second.start.y) < 0;
  }
  if (first.kind !== "arc" || second.kind !== "arc") return true;
  return Math.sign(first.bulge) !== Math.sign(second.bulge) ||
    4 * (Math.atan(Math.abs(first.bulge)) + Math.atan(Math.abs(second.bulge))) > fullTurn + angularSlack;
}

/** A profile boundary may meet itself only where consecutive edges share a vertex. */
function requireSimpleLoop(edges: readonly PolylineSegment[]) {
  const count = edges.length;
  const crossing = () => new RevolveError("The profile boundary crosses or touches itself. Revolve needs one simple closed loop.");
  const vertex = (parameter: unknown, index: number) =>
    parameter === 0 ? index : parameter === 1 ? (index + 1) % count : -1;
  const bounds = edges.map(edgeBounds);
  const order = bounds.map((_, index) => index).sort((a, b) => bounds[a].minX - bounds[b].minX);
  for (const [position, i] of order.entries()) {
    for (let next = position + 1; next < order.length && bounds[order[next]].minX <= bounds[i].maxX; next++) {
      const j = order[next];
      if (bounds[i].minY > bounds[j].maxY || bounds[j].minY > bounds[i].maxY) continue;
      const [a, b] = i < j ? [i, j] : [j, i];
      const adjacent = b === a + 1 || (a === 0 && b === count - 1);
      let hits: ReturnType<typeof segmentContacts>;
      try {
        hits = segmentContacts(edges[a], edges[b], "trim", "trim");
      } catch (error) {
        throw new RevolveError(error instanceof Error ? error.message : String(error));
      }
      if (hits.kind === "coincident") {
        if (adjacent) {
          const [lead, follow] = b === a + 1 && !(count === 2 && edges[a].kind === "line") ? [edges[a], edges[b]] : [edges[b], edges[a]];
          if (count === 2 ? overlapsItself(edges[a], edges[b]) : overlapsItself(lead, follow)) throw crossing();
        } else if ([edges[b].start, edges[b].end].some(point => coincidentContactStation(edges[a], point) !== undefined) ||
            [edges[a].start, edges[a].end].some(point => coincidentContactStation(edges[b], point) !== undefined)) {
          throw crossing();
        }
        continue;
      }
      for (const contact of hits.contacts) {
        const shared = vertex(contact.first.parameter, a);
        if (shared < 0 || shared !== vertex(contact.second.parameter, b)) throw crossing();
      }
    }
  }
}

function sweepFactor(angleDegrees: number) {
  if (typeof angleDegrees !== "number" || !Number.isFinite(angleDegrees) || angleDegrees < minimumAngle ||
      (angleDegrees > 360 - minimumAngle && angleDegrees !== 360)) {
    throw new RevolveError("Use a sweep angle from 0.0001 to 359.9999 degrees, or a full 360 degrees.");
  }
  return angleDegrees === 360 ? fullTurn : angleDegrees * (Math.PI / 180);
}

/**
 * Validate a closed planar profile and an axis in the same plane, and predict the solid's volume and
 * surface area. Throws RevolveError and changes nothing when the sweep is not admissible.
 */
export function planRevolve(shape: Shape, axisStart: Point, axisEnd: Point, angleDegrees = 360): RevolvePlan {
  if (!shape || (shape.kind !== "circle" && shape.kind !== "polyline")) {
    throw new RevolveError("Revolve needs a circle or a closed polyline as its profile.");
  }
  finitePoint(axisStart, "axis start");
  finitePoint(axisEnd, "axis end");
  const axisLength = Math.hypot(axisEnd.x - axisStart.x, axisEnd.y - axisStart.y);
  if (!(axisLength >= minimumFeature)) throw new RevolveError("The two axis points must be distinct.");
  if (axisLength > maximumDimension) throw new RevolveError("The axis points are too far apart.");
  const radians = sweepFactor(angleDegrees);
  const direction = { x: (axisEnd.x - axisStart.x) / axisLength, y: (axisEnd.y - axisStart.y) / axisLength };
  const origin = { x: axisStart.x, y: axisStart.y };
  const frame = (point: Point): FramePoint => {
    const x = point.x - origin.x;
    const y = point.y - origin.y;
    const d = direction.x * y - direction.y * x;
    return { s: direction.x * x + direction.y * y, d: Math.abs(d) <= onAxis ? 0 : d };
  };
  const relative = (point: Point, { s, d }: FramePoint): Point =>
    d === 0 ? { x: s * direction.x, y: s * direction.y } : { x: point.x - origin.x, y: point.y - origin.y };
  const tooLarge = () => new RevolveError("The profile is too large or too far from the axis start. Keep every dimension within 1000000 units.");
  const tooClose = () => new RevolveError("The profile comes within 0.000001 of the axis without ending on it. Move it clear of the axis or snap its vertices onto the axis.");
  const caps = radians === fullTurn ? 0 : 2;
  const finish = (profile: RevolveProfile, profileArea: number, moment: number, lateral: number, reach: number, length: number): RevolvePlan => {
    const expectedVolume = radians * Math.abs(moment);
    const expectedSurfaceArea = radians * Math.abs(lateral) + caps * profileArea;
    if (!(profileArea >= minimumFeature ** 2) || !(reach >= minimumFeature) || !(expectedVolume > 0) || !(expectedSurfaceArea > 0)) {
      throw new RevolveError("The profile encloses no measurable area off the axis.");
    }
    if (!(reach <= maximumDimension) || !(length <= maximumDimension) ||
        !Number.isFinite(expectedVolume) || !Number.isFinite(expectedSurfaceArea)) throw tooLarge();
    return Object.freeze({ origin, direction, angleDegrees, profile, profileArea, expectedVolume, expectedSurfaceArea, reach, length });
  };

  if (shape.kind === "circle") {
    finitePoint(shape.center, "circle centre");
    const { radius } = shape;
    if (!Number.isFinite(radius) || radius < minimumFeature) throw new RevolveError("The circle radius is too small to revolve.");
    const center = frame(shape.center);
    const offset = Math.abs(center.d);
    if (offset < radius) throw new RevolveError("The axis crosses the profile. Place the axis outside the circle.");
    if (offset - radius < minimumFeature) throw new RevolveError("The circle touches the axis. Move it at least 0.000001 clear of the axis.");
    if (Math.abs(center.s) + radius > maximumDimension) throw tooLarge();
    const area = Math.PI * radius * radius;
    return finish({ kind: "circle", center: relative(shape.center, center), radius },
      area, area * offset, fullTurn * radius * offset, offset + radius, 2 * radius);
  }

  if (!shape.closed) throw new RevolveError("Revolve needs a closed polyline. Close the profile first.");
  for (const { point, bulge } of shape.vertices) {
    finitePoint(point, "profile vertex");
    if (!Number.isFinite(bulge)) throw new RevolveError("The profile has an arc segment that is not finite.");
  }
  const segments = polylineSegments(shape);
  if (segments.length < 2) throw new RevolveError("The profile needs at least two edges to enclose an area.");
  if (segments.length > maximumEdges) throw new RevolveError(`The profile has more than ${maximumEdges} edges.`);
  requireSimpleLoop(segments);

  const distances: number[] = [];
  const stations: number[] = [];
  const edges: RevolveEdge[] = [];
  let area = 0;
  let moment = 0;
  let lateral = 0;
  for (const segment of segments) {
    const start = frame(segment.start);
    const end = frame(segment.end);
    const chord = Math.hypot(end.s - start.s, end.d - start.d);
    if (chord < minimumFeature) throw new RevolveError("The profile has an edge shorter than 0.000001.");
    if (start.d !== 0 && Math.abs(start.d) < minimumFeature) throw tooClose();
    distances.push(start.d);
    stations.push(start.s);
    const cross = start.s * end.d - end.s * start.d;
    area += cross / 2;
    moment += (start.d + end.d) * cross / 6;
    const from = relative(segment.start, start);
    const to = relative(segment.end, end);
    if (segment.kind === "line") {
      lateral += chord * (start.d + end.d) / 2;
      edges.push({ kind: "line", start: from, end: to });
      continue;
    }
    const { bulge } = segment;
    const turn = Math.sign(bulge);
    const angle = 4 * Math.atan(Math.abs(bulge));
    const radius = chord * (1 + bulge * bulge) / (4 * Math.abs(bulge));
    const toCenter = (1 - bulge * bulge) / (4 * bulge);
    const center = {
      s: (start.s + end.s) / 2 - toCenter * (end.d - start.d),
      d: (start.d + end.d) / 2 + toCenter * (end.s - start.s),
    };
    // The apex lies a sagitta to the right of the chord for a counter-clockwise arc.
    const apex = {
      s: (start.s + end.s) / 2 + bulge / 2 * (end.d - start.d),
      d: (start.d + end.d) / 2 - bulge / 2 * (end.s - start.s),
    };
    const outward = (apex.d - center.d) / radius;
    const half = Math.sin(angle / 2);
    const segmentArea = radius * radius * segmentFactor(angle) / 2;
    area += turn * segmentArea;
    moment += turn * (segmentArea * center.d + 2 / 3 * radius ** 3 * half ** 3 * outward);
    lateral += radius * angle * center.d + 2 * radius * radius * half * outward;
    const startAngle = Math.atan2(start.d - center.d, start.s - center.s);
    for (const side of [1, -1]) {
      const travel = (((side * Math.PI / 2 - startAngle) * turn) % fullTurn + fullTurn) % fullTurn;
      if (travel > angle + angularSlack && travel < fullTurn - angularSlack) continue;
      const extreme = center.d + side * radius;
      if (Math.abs(extreme) < minimumFeature) {
        throw new RevolveError("A profile arc is tangent to the axis or nearly touches it. Only profile vertices may lie on the axis.");
      }
      distances.push(extreme);
    }
    stations.push(center.s - radius, center.s + radius);
    const mid = frame(segment.midpoint);
    edges.push({ kind: "arc", start: from, mid: relative(segment.midpoint, mid), end: to });
  }
  if (!distances.every(Number.isFinite) || !stations.every(Number.isFinite)) throw tooLarge();
  if (distances.some(d => d > 0) && distances.some(d => d < 0)) {
    throw new RevolveError("The axis crosses the profile. Keep the whole profile on one side of the axis.");
  }
  const reach = Math.max(...distances.map(Math.abs));
  const length = Math.max(...stations) - Math.min(...stations);
  return finish({ kind: "loop", edges }, Math.abs(area), moment, lateral, reach, length);
}
