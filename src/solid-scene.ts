import type { CadDocument, Point, SolidFeature } from "./cad.ts";
import type { RevolvedSolid } from "./revolve-kernel.ts";
import type { SolidGeometry } from "./solid-view.ts";

/** One built solid and the drawing point its mesh coordinates are measured from. */
export type SceneSolid = Readonly<{ origin: Point; solid: RevolvedSolid }>;

/** Display data for several solids in one frame, and where that frame sits in the drawing. */
export type SolidScene = Readonly<{
  geometry: SolidGeometry;
  /** Drawing coordinates of the frame's origin: the centre of the solids' combined extents. */
  origin: readonly [number, number, number];
  triangleCount: number;
}>;

/** Largest combined display mesh the 3D view accepts. */
export const maximumSceneTriangles = 4_000_000;

/**
 * Identify a solid by the shape it defines. Two solids with the same profile, axis and sweep have
 * the same key whatever their ID or layer, so one kernel build serves both and survives undo and redo.
 */
export function solidKey({ profile, axisStart, axisEnd, angleDegrees }: SolidFeature): string {
  return JSON.stringify([profile, axisStart, axisEnd, angleDegrees]);
}

/** The stored solids the 3D view should show: those on visible layers, in document order. */
export function visibleSolids({ solids, layers }: CadDocument): readonly SolidFeature[] {
  const visible = new Set(layers.filter(layer => layer.visible).map(layer => layer.id));
  return solids.filter(solid => visible.has(solid.layerId));
}

/**
 * Place several kernel tessellations in one display frame. Each mesh is stored relative to its own
 * origin in single precision; the shift to the common frame is computed in double precision from
 * drawing coordinates before the result is narrowed again. The result is for display only.
 */
export function mergeSolids(items: readonly SceneSolid[]): SolidScene | undefined {
  if (!items.length) return undefined;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let vertexFloats = 0;
  let indexCount = 0;
  let edgeFloats = 0;
  let groupCount = 0;
  for (const { solid } of items) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], solid.bounds.min[axis]);
      max[axis] = Math.max(max[axis], solid.bounds.max[axis]);
    }
    vertexFloats += solid.positions.length;
    indexCount += solid.indices.length;
    edgeFloats += solid.edgePoints.length;
    groupCount += solid.edgeGroups.length;
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) throw new RangeError("The solids have no finite extent.");
  if (indexCount / 3 > maximumSceneTriangles) {
    throw new RangeError(`The solids need ${indexCount / 3} display triangles together; the 3D view accepts ${maximumSceneTriangles}.`);
  }
  const origin = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] as const;
  const positions = new Float32Array(vertexFloats);
  const normals = new Float32Array(vertexFloats);
  const indices = new Uint32Array(indexCount);
  const edgePoints = new Float32Array(edgeFloats);
  const edgeGroups = new Int32Array(groupCount);
  let vertexAt = 0;
  let indexAt = 0;
  let edgeAt = 0;
  let groupAt = 0;
  for (const { origin: own, solid } of items) {
    const shift = [own.x - origin[0], own.y - origin[1], -origin[2]];
    for (let index = 0; index < solid.positions.length; index++) {
      positions[vertexAt + index] = solid.positions[index] + shift[index % 3];
    }
    normals.set(solid.normals, vertexAt);
    const firstVertex = vertexAt / 3;
    for (let index = 0; index < solid.indices.length; index++) indices[indexAt + index] = solid.indices[index] + firstVertex;
    for (let index = 0; index < solid.edgePoints.length; index++) {
      edgePoints[edgeAt + index] = solid.edgePoints[index] + shift[index % 3];
    }
    for (let group = 0; group + 2 < solid.edgeGroups.length; group += 3) {
      edgeGroups[groupAt + group] = solid.edgeGroups[group] + edgeAt;
      edgeGroups[groupAt + group + 1] = solid.edgeGroups[group + 1];
      edgeGroups[groupAt + group + 2] = solid.edgeGroups[group + 2];
    }
    vertexAt += solid.positions.length;
    indexAt += solid.indices.length;
    edgeAt += solid.edgePoints.length;
    groupAt += solid.edgeGroups.length;
  }
  return { geometry: { positions, normals, indices, edgePoints, edgeGroups }, origin, triangleCount: indexCount / 3 };
}
