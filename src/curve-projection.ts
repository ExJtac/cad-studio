import { alongAxis, cross, difference, dot, lineFrame, roundoff } from "./analytic.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import { arcPointAt, samePoint, type Arc } from "./geometry.ts";
import { polylineArcPoint, polylineSegments, type CurvedPolylineSegment, type Polyline, type PolylineSegment } from "./polyline.ts";

export type ProjectableEdge = PolylineSegment | Readonly<{ kind: "round"; arc: Arc }>;
type EdgeProjection = Readonly<{ point: Point; parameter: number; distance: number; uncertainty: number; ambiguous: boolean }>;

export function pointAtEdge(edge: ProjectableEdge, parameter: number): Point {
  if (edge.kind === "arc") return polylineArcPoint(edge,parameter);
  if (edge.kind === "round") return arcPointAt(edge.arc,parameter);
  if (parameter === 0) return edge.start;
  if (parameter === 1) return edge.end;
  const frame = lineFrame(edge);
  return alongAxis(frame.origin,frame.axis,frame.length*parameter);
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

export function projectFiniteEdge(edge: ProjectableEdge, pick: Point): readonly EdgeProjection[] {
  const start = pointAtEdge(edge,0);
  const end = pointAtEdge(edge,1);
  const span = Math.hypot(start.x-end.x,start.y-end.y);
  const values: EdgeProjection[] = [];
  const add = (parameter: number, ambiguous = false) => {
    const point = pointAtEdge(edge,parameter);
    const distance = Math.hypot(point.x-pick.x,point.y-pick.y);
    if (!Number.isFinite(distance)) return;
    if (parameter > 0 && parameter < 1 && !ambiguous) {
      if (samePoint(point,start)) parameter = 0;
      else if (samePoint(point,end)) parameter = 1;
    }
    const scale = edge.kind === "round" ? Math.min(edge.arc.radius,span || edge.arc.radius) : span;
    values.push({parameter,point,distance,uncertainty:roundoff*Math.max(scale,distance),ambiguous});
  };

  if (samePoint(pick,start) || samePoint(pick,end)) add(samePoint(pick,start) ? 0 : 1);
  else if (edge.kind === "line") {
    const frame = lineFrame(edge);
    const projected = dot(difference(pick,frame.origin),frame.axis);
    add(projected <= 0 ? 0 : projected >= frame.length ? 1 : projected/frame.length);
  } else if (samePoint(pick,edge.arc.center)) add(0.5,true);
  else {
    const parameter = edge.kind === "round" ? roundParameter(edge.arc,pick) : bulgedParameter(edge,pick);
    if (parameter >= 0 && parameter <= 1) add(parameter);
    else { add(0); add(1); }
  }
  return values;
}

export function pickProjectedPolylineArc(polyline: Polyline, pick: Point): number {
  const segments = polylineSegments(polyline);
  const projections = segments.flatMap((edge,index) => projectFiniteEdge(edge,pick).map(projection => ({...projection,index})));
  const best = projections.reduce<typeof projections[number] | undefined>((prior,value) =>
    !prior || value.distance < prior.distance ? value : prior,undefined);
  if (!best) throw new Error("No finite polyline segment could be resolved at this pick.");
  if (best.ambiguous || projections.some(candidate =>
    (candidate.index !== best.index || candidate.parameter !== best.parameter) &&
    Math.abs(candidate.distance-best.distance) <= candidate.uncertainty+best.uncertainty)) {
    throw new Error("The polyline segment pick is ambiguous. Pick closer to a single curved segment.");
  }
  if (segments[best.index].kind !== "arc") throw new Error("Pick a curved polyline segment.");
  return best.index;
}
