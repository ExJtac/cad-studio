import { coordinateStep, cross, difference, dot, exactDelta, lattice, roundLatticeRatio, roundoff, type ExactFraction } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { CurvedDimensionSource } from "./radial-source.ts";
import type { Point } from "./cad.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineArcFromBulge, polylineArcPoint, type CurvedPolylineSegment, type PolylineSegment } from "./polyline.ts";

export type ProjectableEdge = PolylineSegment | Readonly<{ kind: "round"; arc: Arc }>;
export type EdgeParameter = number | ExactFraction;
type EdgeProjection<Parameter = EdgeParameter> = Readonly<{
  point: Point; parameter: Parameter; distance: number; uncertainty: number; ambiguous: boolean;
}>;

const unit = lattice(1);
type LineEdge = Extract<ProjectableEdge, { kind: "line" }>;
function linePointAtRatio(start: Point, direction: ReturnType<typeof exactDelta>, numerator: bigint, denominator: bigint): Point {
  return {
    x: roundLatticeRatio(lattice(start.x) * denominator + direction.x * numerator, denominator),
    y: roundLatticeRatio(lattice(start.y) * denominator + direction.y * numerator, denominator),
  };
}

function lineProjection(edge: LineEdge, pick: Point): { parameter: EdgeParameter; point: Point } {
  const direction = exactDelta(edge.end, edge.start);
  const displacement = exactDelta(pick, edge.start);
  const numerator = direction.x * displacement.x + direction.y * displacement.y;
  const denominator = direction.x ** 2n + direction.y ** 2n;
  if (numerator <= 0n) return { parameter: 0, point: edge.start };
  if (numerator >= denominator) return { parameter: 1, point: edge.end };
  return {
    parameter: { numerator, denominator },
    point: linePointAtRatio(edge.start, direction, numerator, denominator),
  };
}

export function pointAtEdge(edge: ProjectableEdge, parameter: number): Point {
  if (edge.kind === "arc") return polylineArcPoint(edge,parameter);
  if (edge.kind === "round") return arcPointAt(edge.arc,parameter);
  if (parameter === 0) return edge.start;
  if (parameter === 1) return edge.end;
  return linePointAtRatio(edge.start, exactDelta(edge.end, edge.start), lattice(parameter), unit);
}

function roundParameter(arc: Arc, pick: Point): number {
  const arm = difference(pick,arc.center);
  const start = angleComponents(arc.startAngle);
  const scale = Math.max(Math.abs(arm.x),Math.abs(arm.y));
  const unit = {x:arm.x/scale,y:arm.y/scale};
  const turn = Math.atan2(cross(start,unit),dot(start,unit))*(180/Math.PI);
  return normalizeAngle(turn)/arc.sweepAngle;
}

function bulgedParameter(edge: CurvedPolylineSegment, pick: Point): number {
  const {axis} = edge.chord;
  const arm = difference(pick,edge.midpoint);
  const scale = Math.max(Math.abs(arm.x),Math.abs(arm.y),edge.arc.radius);
  const local = {x:arm.x/scale,y:arm.y/scale};
  const normal = {x:-axis.y,y:axis.x};
  const turn = Math.atan2(dot(local,axis),edge.arc.radius/scale-Math.sign(edge.bulge)*dot(local,normal));
  return 0.5+turn/(4*Math.atan(Math.abs(edge.bulge)));
}

export function projectFiniteEdge(edge: Exclude<ProjectableEdge, LineEdge>, pick: Point): readonly EdgeProjection<number>[];
export function projectFiniteEdge(edge: ProjectableEdge, pick: Point): readonly EdgeProjection[];
export function projectFiniteEdge(edge: ProjectableEdge, pick: Point): readonly EdgeProjection[] {
  const start = pointAtEdge(edge,0);
  const end = pointAtEdge(edge,1);
  const span = Math.hypot(start.x-end.x,start.y-end.y);
  const values: EdgeProjection[] = [];
  const add = (parameter: EdgeParameter, point: Point, ambiguous = false) => {
    const distance = Math.hypot(point.x-pick.x,point.y-pick.y);
    if (!Number.isFinite(distance)) return;
    if (!ambiguous) {
      if (samePoint(point,start)) parameter = 0;
      else if (samePoint(point,end)) parameter = 1;
    }
    const scale = edge.kind === "round" ? Math.min(edge.arc.radius,span || edge.arc.radius) : span;
    values.push({parameter,point,distance,uncertainty:roundoff*Math.max(scale,distance),ambiguous});
  };

  if (samePoint(pick,start) || samePoint(pick,end)) add(samePoint(pick,start) ? 0 : 1, pick);
  else if (edge.kind === "line") {
    const { parameter, point } = lineProjection(edge,pick);
    add(parameter,point);
  } else if (samePoint(pick,edge.arc.center)) add(0.5,pointAtEdge(edge,0.5),true);
  else {
    const parameter = edge.kind === "round" ? roundParameter(edge.arc,pick) : bulgedParameter(edge,pick);
    if (parameter >= 0 && parameter <= 1) add(parameter,pointAtEdge(edge,parameter));
    else { add(0,start); add(1,end); }
  }
  return values;
}

export function pickProjectedSegment(segments: readonly PolylineSegment[], pick: Point): number {
  const projections = segments.flatMap((edge,index) => projectFiniteEdge(edge,pick).map(projection => ({...projection,index})));
  const best = projections.reduce<typeof projections[number] | undefined>((prior,value) =>
    !prior || value.distance < prior.distance ? value : prior,undefined);
  if (!best) throw new Error("No finite polyline segment could be resolved at this pick.");
  if (best.ambiguous || projections.some(candidate =>
    (candidate.index !== best.index || candidate.parameter !== best.parameter) &&
    Math.abs(candidate.distance-best.distance) <= candidate.uncertainty+best.uncertainty)) {
    throw new Error("The polyline segment pick is ambiguous. Pick closer to a single segment.");
  }
  return best.index;
}


export function matchesAtCoordinatePrecision(projection: EdgeProjection, pick: Point): boolean {
  if (projection.distance <= projection.uncertainty) return true;
  return (["x","y"] as const).every(axis => {
    const source = projection.point[axis];
    const entered = pick[axis];
    // The inverse pick and its forward curve evaluation can round onto
    // adjacent lattice points. Compare each coordinate independently so a
    // large orthogonal coordinate cannot hide a distinctly off-source pick.
    const step = Math.max(coordinateStep(source),coordinateStep(entered));
    return Math.abs(source-entered) <= step+projection.uncertainty;
  });
}

export function arcLengthParameterAtPick(
  source: CurvedDimensionSource, pick: Point, requireOnSource = false,
): Readonly<{parameter:number;point:Point}> {
  const reversed = source.kind === "arc" && source.signedSweepAngle < 0;
  const edge: ProjectableEdge = source.kind === "polyline-arc"
    ? polylineArcFromBulge(source.start,source.end,source.bulge)
    : {kind:"round",arc:{kind:"arc",center:source.center,radius:source.radius,
      startAngle:normalizeAngle(source.startAngle+(reversed ? source.signedSweepAngle : 0)),sweepAngle:Math.abs(source.signedSweepAngle)}};
  const options = [...projectFiniteEdge(edge,pick)].sort((first,second) => first.distance-second.distance);
  const [best,alternate] = options;
  if (!best || best.ambiguous ||
      (alternate && alternate.distance-best.distance <= best.uncertainty+alternate.uncertainty)) {
    throw new Error("The point is ambiguous on this source arc. Choose a distinct point on the measured segment.");
  }
  if (requireOnSource && !matchesAtCoordinatePrecision(best,pick)) {
    throw new Error("Enter a point on the chosen source arc, or click its visible stroke.");
  }
  return {parameter:reversed ? 1-best.parameter : best.parameter,point:best.point};
}
