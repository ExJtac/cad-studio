import type { OcctKernel } from "occt-wasm";
import type { Point } from "./cad.ts";
import type { RevolvePlan } from "./revolve.ts";

/**
 * A revolved solid copied out of the kernel. Mesh and edge coordinates are relative to the plan's
 * origin, with the drawing plane at z = 0. The centre of mass and bounds are in drawing coordinates.
 */
export type RevolvedSolid = Readonly<{
  volume: number;
  surfaceArea: number;
  centerOfMass: readonly [number, number, number];
  bounds: Readonly<{ min: readonly [number, number, number]; max: readonly [number, number, number] }>;
  faceCount: number;
  edgeCount: number;
  triangleCount: number;
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  edgePoints: Float32Array;
  edgeGroups: Int32Array;
}>;

/** Relative disagreement allowed between the kernel's measurements and the Pappus predictions. */
export const revolveMeasurementTolerance = 1e-6;
const maximumTriangles = 2_000_000;
const lift = ({ x, y }: Point) => ({ x, y, z: 0 });

function agrees(actual: number, expected: number) {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= revolveMeasurementTolerance * expected;
}

/** Build, check, measure and tessellate the solid, then release every kernel handle it created. */
export function revolveSolid(kernel: OcctKernel, plan: RevolvePlan): RevolvedSolid {
  const mark = kernel.checkpoint();
  try {
    const { profile } = plan;
    const boundary = profile.kind === "circle"
      ? [kernel.makeCircleEdge(lift(profile.center), { x: 0, y: 0, z: 1 }, profile.radius)]
      : profile.edges.map(edge => edge.kind === "line"
        ? kernel.makeLineEdge(lift(edge.start), lift(edge.end))
        : kernel.makeArcEdge(lift(edge.start), lift(edge.mid), lift(edge.end)));
    const face = kernel.makeFace(kernel.makeWire(boundary));
    const radians = plan.angleDegrees === 360 ? 2 * Math.PI : plan.angleDegrees * (Math.PI / 180);
    const solid = kernel.revolve(face, { point: { x: 0, y: 0, z: 0 }, direction: lift(plan.direction) }, radians);
    if (!kernel.isValid(solid) || kernel.subShapeCount(solid, "solid") !== 1) {
      throw new Error("The solid kernel did not produce one valid solid for this profile and axis.");
    }
    const volume = kernel.getVolume(solid);
    const surfaceArea = kernel.getSurfaceArea(solid);
    if (!agrees(volume, plan.expectedVolume) || !agrees(surfaceArea, plan.expectedSurfaceArea)) {
      throw new Error("The solid kernel's volume or surface area disagrees with the independent profile calculation, so the solid was discarded.");
    }
    const center = kernel.getCenterOfMass(solid);
    const box = kernel.getBoundingBox(solid);
    const size = Math.max(2 * plan.reach, plan.length);
    const mesh = kernel.tessellate(solid, { linearDeflection: size / 2000, angularDeflection: 0.12 });
    const edges = kernel.wireframe(solid, { deflection: size / 4000 });
    const numbers = [center.x, center.y, center.z, box.xmin, box.ymin, box.zmin, box.xmax, box.ymax, box.zmax];
    if (!numbers.every(Number.isFinite) || mesh.triangleCount < 4 || mesh.triangleCount > maximumTriangles ||
        mesh.positions.length !== mesh.normals.length || mesh.indices.length !== mesh.triangleCount * 3) {
      throw new Error("The solid kernel did not return a usable display mesh for this solid.");
    }
    const { x, y } = plan.origin;
    return {
      volume, surfaceArea,
      centerOfMass: [center.x + x, center.y + y, center.z],
      bounds: { min: [box.xmin + x, box.ymin + y, box.zmin], max: [box.xmax + x, box.ymax + y, box.zmax] },
      faceCount: kernel.subShapeCount(solid, "face"),
      edgeCount: kernel.subShapeCount(solid, "edge"),
      triangleCount: mesh.triangleCount,
      positions: mesh.positions.slice(), normals: mesh.normals.slice(), indices: mesh.indices.slice(),
      edgePoints: edges.points.slice(), edgeGroups: edges.edgeGroups.slice(),
    };
  } finally {
    kernel.releaseSince(mark);
  }
}
