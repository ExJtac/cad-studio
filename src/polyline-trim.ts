import type { Point, Shape } from "./cad.ts";
import { samePoint } from "./geometry.ts";
import { compareStations, nearestStation, pathEndpoint, pathStation, slicePolyline, type Station } from "./path-slice.ts";
import { finiteBoundaries, intersectionPrecision, sameCurveRay, segmentCuts } from "./polyline-intersections.ts";
import { polylineSegments, type Polyline, type PolylineSegment } from "./polyline.ts";

function isPickedCut(edges: readonly PolylineSegment[], pick: Point, picked: Station, cut: Station): boolean {
  if (compareStations(cut, picked) === 0) return true;
  if (cut.index !== picked.index) return false;
  if (samePoint(cut.point, picked.point) || samePoint(cut.point, pick)) return true;
  const edge = edges[cut.index];
  if (edge?.kind !== "arc" || cut.parameter === 0) return false;
  // The pick and intersection use different numerical producers. A pick
  // on the actual cut ray must not choose a side due to their atan2 rounding.
  return sameCurveRay(edge, cut.point, pick);
}

export function trimPolyline(target: Polyline, inputs: readonly Shape[], pick: Point): readonly Polyline[] {
  const edges = polylineSegments(target);
  const path = { edges, closed: target.closed };
  const picked = nearestStation(path, pick, "Trim");
  const boundaries = finiteBoundaries(inputs);
  const first = pathEndpoint(path, false);
  const last = pathEndpoint(path, true);
  const ordered = edges.flatMap((edge, index) => boundaries.flatMap(boundary =>
    segmentCuts(edge, boundary, "trim").map(cut => pathStation(path, index, cut.parameter, cut.point)),
  )).sort(compareStations);
  const cuts: Station[] = [];
  for (const cut of ordered) {
    if (!path.closed && (compareStations(cut, first) === 0 || compareStations(cut, last) === 0)) continue;
    const prior = cuts.at(-1);
    if (prior && compareStations(prior, cut) === 0) {
      if (!samePoint(prior.point, cut.point)) throw new Error(intersectionPrecision);
      continue;
    }
    if (prior && prior.index === cut.index && samePoint(prior.point, cut.point)) throw new Error(intersectionPrecision);
    cuts.push(cut);
  }
  if (path.closed && cuts.length < 2) throw new Error("Trimming a closed polyline requires at least two distinct cutting intersections.");
  if (!cuts.length) throw new Error("The boundaries do not cut the interior of the target.");
  if (cuts.some(cut => isPickedCut(edges, pick, picked, cut))) {
    throw new Error("The pick is on a cutting boundary. Pick inside the interval to remove.");
  }
  const next = cuts.findIndex(cut => compareStations(cut, picked) > 0);
  const slice = (from: Station, to: Station) => slicePolyline(target, edges, from, to, "Trim");
  if (path.closed) {
    const after = next < 0 ? cuts[0] : cuts[next];
    const before = next < 1 ? cuts.at(-1)! : cuts[next - 1];
    return [slice(after, compareStations(after, before) < 0 ? before : { ...before, index: before.index + edges.length })];
  }
  const parts: Polyline[] = [];
  if (next !== 0) parts.push(slice(first, next < 0 ? cuts.at(-1)! : cuts[next - 1]));
  if (next >= 0) parts.push(slice(cuts[next], last));
  return parts;
}
