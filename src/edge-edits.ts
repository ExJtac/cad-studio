import { chooseSplineExtendEndpoint, extendSplineGeometry, trimSplineGeometry } from "./spline-edge-edits.ts";
import { chooseEllipseExtendEndpoint, circularEllipseCuts, extendEllipse, trimEllipse, validateCircularEllipseContacts } from "./ellipse-edge-edits.ts";
import { trimPolyline } from "./polyline-trim.ts";
import { choosePolylineExtendEndpoint, extendPolyline } from "./polyline-extend.ts";
import { includesArcAngle, normalizeAngle } from "./angles.ts";
import { arcEndpoints, direction, samePoint } from "./geometry.ts";
import type { Point, Shape } from "./cad.ts";
import { alongAxis, cross, difference, dot, exactDelta, finite, lattice, latticeLength, lineFrame, roundoff, supportingLineIntersection, type LineFrame } from "./analytic.ts";
import { canonicalPolylineArc, CanonicalPolylineArcError, polylineSegments } from "./polyline.ts";

type Line = Extract<Shape, { kind: "line" }>;
type Arc = Extract<Shape, { kind: "arc" }>;
type Circle = Extract<Shape, { kind: "circle" }>;
type Circular = Arc | Circle;
type Boundary = Line | Circular;
type Interval = readonly [number, number];
export type ExtendEndpoint = "start" | "end";

const angleTolerance = 360 * roundoff;
function onLineDistance(frame: LineFrame, value: number): boolean {
  return value >= 0 && value <= frame.length;
}

function onCircularPart(shape: Circular, position: Point): boolean {
  if (shape.kind === "circle") return true;
  const [start, end] = arcEndpoints(shape);
  return samePoint(start, position) || samePoint(end, position) || includesArcAngle(shape, direction(shape.center, position));
}

function progressOnArc(shape: Arc, angle: number): number {
  const progress = normalizeAngle(angle - shape.startAngle);
  return progress > 360 - angleTolerance ? 0 : progress;
}

function overlapCut(first: Interval, second: Interval, label: string): readonly number[] {
  const start = Math.max(first[0], second[0]);
  const end = Math.min(first[1], second[1]);
  if (end > start) throw new Error(`Coincident ${label} overlap the editing span and cannot define an isolated cut.`);
  return end === start ? [start] : [];
}

function lineLineDistances(target: LineFrame, boundary: LineFrame, span: Interval): readonly number[] {
  const intersection = supportingLineIntersection(target, boundary);
  if (intersection.kind === "parallel") {
    if (!intersection.coincident) return [];
    const start = finite(dot(difference(boundary.origin, target.origin), target.axis));
    const end = finite(start + dot(boundary.axis, target.axis) * boundary.length);
    return overlapCut(span, [Math.min(start, end), Math.max(start, end)], "line segments");
  }
  return onLineDistance(boundary, intersection.second) ? [intersection.first] : [];
}

function exactLineHalfChord(frame: LineFrame, circle: Circular): number | null {
  const axis = exactDelta(frame.end, frame.origin);
  const arm = exactDelta(circle.center, frame.origin);
  const lengthSquared = axis.x ** 2n + axis.y ** 2n;
  const area = arm.x * axis.y - arm.y * axis.x;
  const discriminant = lattice(circle.radius) ** 2n * lengthSquared - area ** 2n;
  return discriminant < 0n ? null : latticeLength(discriminant, lengthSquared);
}

function lineCircleDistances(frame: LineFrame, circle: Circular): readonly number[] {
  const arm = difference(circle.center, frame.origin);
  const height = Math.abs(finite(cross(arm, frame.axis)));
  const errorBand = roundoff * Math.abs(arm.x * frame.axis.y) + roundoff * Math.abs(arm.y * frame.axis.x) + roundoff * circle.radius;
  let halfChord: number;
  if (Math.abs(height - circle.radius) <= errorBand) {
    const chord = exactLineHalfChord(frame, circle);
    if (chord === null) return [];
    halfChord = chord;
  } else {
    if (height > circle.radius) return [];
    const ratio = height / circle.radius;
    halfChord = circle.radius * Math.sqrt((1 - ratio) * (1 + ratio));
  }
  const along = finite(dot(arm, frame.axis));
  if (halfChord === 0) return [along];
  const first = finite(along - halfChord);
  const last = finite(along + halfChord);
  if (first === last) throw new Error("The two intersections coincide at available coordinate precision.");
  return [first, last];
}

function exactCircularChord(first: Circular, second: Circular): { along: number; half: number } | null {
  const arm = exactDelta(second.center, first.center);
  const distanceSquared = arm.x ** 2n + arm.y ** 2n;
  const a = lattice(first.radius);
  const b = lattice(second.radius);
  const outer = (a + b) ** 2n - distanceSquared;
  const inner = distanceSquared - (a - b) ** 2n;
  if (outer < 0n || inner < 0n) return null;
  const center = a ** 2n - b ** 2n + distanceSquared;
  const divisor = 4n * distanceSquared;
  return {
    along: (center < 0n ? -1 : 1) * latticeLength(center ** 2n, divisor),
    half: latticeLength(outer * inner, divisor),
  };
}

function circularIntersections(first: Circular, second: Circular): readonly Point[] {
  const arm = difference(second.center, first.center);
  const separation = finite(Math.hypot(arm.x, arm.y));
  if (separation === 0) return [];
  const radiusDifference = first.radius - second.radius;
  const farLimit = first.radius + second.radius;
  const nearLimit = Math.abs(radiusDifference);
  const scale = Math.max(first.radius, second.radius, separation);
  const errorBand = roundoff * scale;
  const axis = { x: arm.x / separation, y: arm.y / separation };
  const across = { x: -axis.y, y: axis.x };
  let along: number;
  let halfChord: number;
  if (Math.abs(separation - farLimit) <= errorBand || Math.abs(separation - nearLimit) <= errorBand) {
    const chord = exactCircularChord(first, second);
    if (chord === null) return [];
    ({ along, half: halfChord } = chord);
  } else {
    if (separation > farLimit || separation < nearLimit) return [];
    const firstRadius = first.radius / scale;
    const sum = firstRadius + second.radius / scale;
    const distance = separation / scale;
    const center = finite((radiusDifference / scale * sum + distance * distance) / (2 * distance));
    const ratio = Math.abs(center) / firstRadius;
    if (ratio >= 1) throw new Error("The circular intersection cannot be resolved at this coordinate precision.");
    along = finite(center * scale);
    halfChord = first.radius * Math.sqrt((1 - ratio) * (1 + ratio));
  }
  const base = alongAxis(first.center, axis, along);
  if (halfChord === 0) return [base];
  const a = alongAxis(base, across, halfChord);
  const b = alongAxis(base, across, -halfChord);
  if (samePoint(a, b)) throw new Error("The two intersections coincide at available coordinate precision.");
  return [a, b];
}

function boundariesOf(inputs: readonly Shape[]): readonly Boundary[] {
  if (!inputs.length) throw new Error("Select at least one other visible boundary.");
  const result: Boundary[] = [];
  for (const shape of inputs) {
    switch (shape.kind) {
      case "line":
      case "arc":
      case "circle":
        result.push(shape);
        break;
      case "polyline":
        for (const segment of polylineSegments(shape)) {
          try {
            result.push(segment.kind === "arc" ? canonicalPolylineArc(segment) : segment);
          } catch (error) {
            if (!(error instanceof CanonicalPolylineArcError)) throw error;
            throw new Error("This curved boundary exceeds Trim or Extend precision at these coordinates. Move it nearer the origin or choose a different boundary.", { cause: error });
          }
        }
        break;
      default:
        throw new Error("Use lines, arcs, circles or polylines as boundaries.");
    }
  }
  return result;
}

function lineCuts(target: LineFrame, boundaries: readonly Boundary[], span: Interval): readonly number[] {
  return boundaries.flatMap(boundary => {
    if (boundary.kind === "line") return lineLineDistances(target, lineFrame(boundary), span);
    const distances = lineCircleDistances(target, boundary);
    if (boundary.kind === "circle") return distances;
    return distances.filter(t => onCircularPart(boundary, alongAxis(target.origin, target.axis, t)));
  });
}

function overlappingCircleParts(target: Circular, boundary: Circular, span: Interval): readonly number[] {
  if (boundary.kind === "circle") return overlapCut(span, [0, 360], "circular boundaries");
  const start = normalizeAngle(boundary.startAngle - (target.kind === "arc" ? target.startAngle : 0));
  const end = start + boundary.sweepAngle;
  const sweeps: Interval[] = end < 360 ? [[start, end]] : [[start, 360], [0, end - 360]];
  return sweeps.flatMap(sweep => overlapCut(span, sweep, "circular boundaries"));
}

function circularCuts(target: Circular, boundaries: readonly Boundary[], span: Interval): readonly number[] {
  return boundaries.flatMap(boundary => {
    let points: readonly Point[];
    if (boundary.kind === "line") {
      const frame = lineFrame(boundary);
      points = lineCircleDistances(frame, target)
        .filter(t => onLineDistance(frame, t))
        .map(t => alongAxis(frame.origin, frame.axis, t));
    } else {
      if (samePoint(target.center, boundary.center) && target.radius === boundary.radius) {
        return overlappingCircleParts(target, boundary, span);
      }
      points = circularIntersections(target, boundary).filter(point => onCircularPart(boundary, point));
    }
    return points.map(point => {
      const angle = direction(target.center, point);
      return target.kind === "circle" ? angle : progressOnArc(target, angle);
    });
  });
}

function distinctCuts(values: readonly number[], tolerance: number): readonly number[] {
  const result: number[] = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    if (result.length === 0 || value - result.at(-1)! > tolerance) result.push(value);
  }
  return result;
}

function survivors(
  hits: readonly number[], end: number, pick: number, tolerance: number,
): readonly (readonly [number, number])[] {
  if (pick < -tolerance || pick > end + tolerance) throw new Error("Pick a point on the target to choose its trimming interval.");
  const cuts = distinctCuts(hits.filter(t => t > tolerance && end - t > tolerance), tolerance);
  if (!cuts.length) throw new Error("The boundaries do not cut the interior of the target.");
  if (cuts.some(t => Math.abs(t - pick) <= tolerance)) throw new Error("The pick is on a cutting boundary. Pick inside the interval to remove.");
  const next = cuts.findIndex(t => t > pick);
  const lower = next === -1 ? cuts.at(-1)! : next === 0 ? 0 : cuts[next - 1];
  const upper = next === -1 ? end : cuts[next];
  const portions: [number, number][] = [];
  if (lower > tolerance) portions.push([0, lower]);
  if (end - upper > tolerance) portions.push([upper, end]);
  if (!portions.length) throw new Error("No positive trimming interval could be resolved.");
  return portions;
}

function circularTrim(target: Circle, hits: readonly number[], pick: number, tolerance = angleTolerance): readonly Arc[] {
  const cuts = [...distinctCuts(hits, tolerance)];
  if (cuts.length > 1 && 360 - cuts.at(-1)! + cuts[0] <= tolerance) cuts.pop();
  if (cuts.length < 2) throw new Error("Trimming a circle requires at least two distinct cutting intersections.");
  if (cuts.some(t => Math.min(Math.abs(t - pick), 360 - Math.abs(t - pick)) <= tolerance)) {
    throw new Error("The pick is on a cutting boundary. Pick inside the interval to remove.");
  }
  const next = cuts.findIndex(t => t > pick);
  const lower = next === -1 ? cuts.at(-1)! : next === 0 ? cuts.at(-1)! - 360 : cuts[next - 1];
  const upper = next === -1 ? cuts[0] + 360 : cuts[next];
  const sweepAngle = 360 - (upper - lower);
  if (sweepAngle <= tolerance || sweepAngle >= 360 - tolerance) {
    throw new Error("No positive trimming interval could be resolved on the circle.");
  }
  return [{ kind: "arc", center: target.center, radius: target.radius, startAngle: normalizeAngle(upper), sweepAngle }];
}

function asLinePath(target: Line) {
  return { kind: "polyline" as const, closed: false,
    vertices: [{ point: target.start, bulge: 0 }, { point: target.end, bulge: 0 }] };
}

function lineFromPath(path: ReturnType<typeof extendPolyline>): Line {
  return { kind: "line", start: path.vertices[0].point, end: path.vertices[1].point };
}

export function trimGeometry(target: Shape, boundaries: readonly Shape[], pick: Point): readonly Shape[] {
  if (target.kind === "spline") return trimSplineGeometry(target, boundaries, pick).pieces;
  if (target.kind === "ellipse") return trimEllipse(target, boundaries, pick);
  if (target.kind === "polyline") return trimPolyline(target, boundaries, pick);
  if (target.kind !== "line" && target.kind !== "arc" && target.kind !== "circle") {
    throw new Error("Trim targets must be lines, arcs, circles or polylines.");
  }
  if (!Number.isFinite(pick.x) || !Number.isFinite(pick.y)) throw new Error("Trim pick coordinates must be finite.");
  const elliptical = boundaries.some(boundary => boundary.kind === "ellipse" || boundary.kind === "spline");
  if (elliptical && target.kind === "line") return trimPolyline(asLinePath(target), boundaries, pick).map(lineFromPath);
  if (elliptical && target.kind !== "line") {
    const angle = direction(target.center, pick);
    const contacts = circularEllipseCuts(target, boundaries, "trim");
    const cuts = contacts.map(contact => contact.progress);
    if (target.kind === "circle") {
      const pieces = circularTrim(target, cuts, angle, 0);
      const index = contacts.findIndex(contact => contact.progress === pieces[0].startAngle);
      validateCircularEllipseContacts(pieces[0], contacts[index], contacts[(index + contacts.length - 1) % contacts.length]);
      return pieces;
    }
    const contactAt = (progress: number) => contacts.find(contact => contact.progress === progress);
    return survivors(cuts, target.sweepAngle, normalizeAngle(angle - target.startAngle), 0).map(([start, end]) => {
      const first = contactAt(start);
      const last = contactAt(end);
      const arc = { kind: "arc" as const, center: target.center, radius: target.radius,
        startAngle: first?.angle ?? target.startAngle, sweepAngle: end - start };
      validateCircularEllipseContacts(arc, first, last);
      return arc;
    });
  }
  const edges = boundariesOf(boundaries);
  if (target.kind === "line") {
    const frame = lineFrame(target);
    const picked = finite(dot(difference(pick, frame.origin), frame.axis));
    return survivors(lineCuts(frame, edges, [0, frame.length]), frame.length, picked, roundoff * frame.length).map(([start, end]) => ({
      kind: "line",
      start: start === 0 ? target.start : alongAxis(frame.origin, frame.axis, start),
      end: end === frame.length ? target.end : alongAxis(frame.origin, frame.axis, end),
    }));
  }
  const angle = direction(target.center, pick);
  const cuts = circularCuts(target, edges, [0, target.kind === "arc" ? target.sweepAngle : 360]);
  if (target.kind === "circle") return circularTrim(target, cuts, angle);
  return survivors(cuts, target.sweepAngle, progressOnArc(target, angle), angleTolerance).map(([start, end]) => ({
    kind: "arc", center: target.center, radius: target.radius,
    startAngle: normalizeAngle(target.startAngle + start), sweepAngle: end - start,
  }));
}

export function chooseExtendEndpoint(target: Shape, pick: Point): ExtendEndpoint {
  if (target.kind === "spline") return chooseSplineExtendEndpoint(target, pick);
  if (target.kind === "ellipse") return chooseEllipseExtendEndpoint(target, pick);
  if (target.kind === "polyline") return choosePolylineExtendEndpoint(target, pick);
  if (target.kind !== "line" && target.kind !== "arc") throw new Error("Extend targets must be lines or arcs with endpoints.");
  const [start, end] = target.kind === "line" ? [target.start, target.end] : arcEndpoints(target);
  const fromStart = difference(pick, start);
  const fromEnd = difference(pick, end);
  const first = finite(Math.hypot(fromStart.x, fromStart.y));
  const second = finite(Math.hypot(fromEnd.x, fromEnd.y));
  if (first === second) throw new Error("The pick is equally close to both endpoints. Pick nearer one end.");
  return first < second ? "start" : "end";
}

export function extendGeometry(target: Shape, boundaries: readonly Shape[], endpoint: ExtendEndpoint): Shape {
  if (endpoint !== "start" && endpoint !== "end") throw new Error("Choose the start or end endpoint to extend.");
  if (target.kind === "spline") return extendSplineGeometry(target, boundaries, endpoint).spline;
  if (target.kind === "ellipse") return extendEllipse(target, boundaries, endpoint);
  if (target.kind === "polyline") return extendPolyline(target, boundaries, endpoint);
  if (target.kind !== "line" && target.kind !== "arc") throw new Error("Extend targets must be lines or arcs with endpoints.");
  const elliptical = boundaries.some(boundary => boundary.kind === "ellipse" || boundary.kind === "spline");
  if (elliptical && target.kind === "line") return lineFromPath(extendPolyline(asLinePath(target), boundaries, endpoint));
  if (elliptical && target.kind === "arc") {
    const hits = circularEllipseCuts(target, boundaries, "extend");
    if (!hits.length) throw new Error("No forward boundary intersection extends this endpoint without making a full circle.");
    const nearest = endpoint === "start" ? hits.at(-1)! : hits[0];
    const sweepAngle = endpoint === "start" ? target.sweepAngle + (360 - nearest.progress) : nearest.progress;
    if (!(sweepAngle > target.sweepAngle && sweepAngle < 360)) throw new Error("Extend cannot retain the circular interval at this precision.");
    const arc = { ...target, sweepAngle, startAngle: endpoint === "start" ? nearest.angle : target.startAngle };
    validateCircularEllipseContacts(arc, endpoint === "start" ? nearest : undefined, endpoint === "end" ? nearest : undefined);
    return arc;
  }
  const edges = boundariesOf(boundaries);
  if (target.kind === "line") {
    const frame = lineFrame(target);
    const tolerance = roundoff * frame.length;
    const cuts = lineCuts(frame, edges, endpoint === "start" ? [-Infinity, 0] : [frame.length, Infinity]);
    let nearest = endpoint === "start" ? -Infinity : Infinity;
    for (const t of cuts) {
      if (endpoint === "start" && t < -tolerance && t > nearest) nearest = t;
      if (endpoint === "end" && t - frame.length > tolerance && t < nearest) nearest = t;
    }
    if (!Number.isFinite(nearest)) throw new Error("No forward boundary intersection extends this endpoint.");
    const position = alongAxis(frame.origin, frame.axis, nearest);
    if (samePoint(position, target[endpoint])) throw new Error("Extension is below available coordinate precision.");
    return endpoint === "start" ? { kind: "line", start: position, end: target.end } : { kind: "line", start: target.start, end: position };
  }

  const hits = circularCuts(target, edges, [target.sweepAngle, 360]).filter(t => t - target.sweepAngle > angleTolerance && 360 - t > angleTolerance);
  if (!hits.length) throw new Error("No forward boundary intersection extends this endpoint without making a full circle.");
  const nearest = hits.reduce((best, hit) => endpoint === "start" ? Math.max(best, hit) : Math.min(best, hit));
  const sweepAngle = endpoint === "start" ? target.sweepAngle + (360 - nearest) : nearest;
  if (sweepAngle >= 360 - angleTolerance) throw new Error("Extension would make a full circle. Use Circle instead.");
  return {
    kind: "arc", center: target.center, radius: target.radius,
    startAngle: endpoint === "start" ? normalizeAngle(target.startAngle + nearest) : target.startAngle, sweepAngle,
  };
}
