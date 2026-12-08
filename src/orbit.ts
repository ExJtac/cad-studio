/** Orthographic turntable camera for model space with +Z up. Angles are in degrees. */
export type OrbitCamera = Readonly<{
  /** Direction of the eye around +Z, measured from +X. */
  azimuth: number;
  /** Height of the eye above the XY plane, from −90 to 90. */
  elevation: number;
  /** 1 fits the model's bounding sphere to the shorter viewport side. */
  zoom: number;
  /** Screen offset in normalized device units. */
  panX: number;
  panY: number;
}>;
export type Vec3 = readonly [number, number, number];
export type ViewName = "iso" | "top" | "front" | "right";

export const minimumZoom = 0.05;
export const maximumZoom = 400;
const fitMargin = 0.9;
const radians = Math.PI / 180;

/** Top looks straight down with drawing +X to the right and +Y up, matching the 2D view. */
export const standardViews: Readonly<Record<ViewName, Readonly<{ azimuth: number; elevation: number }>>> = Object.freeze({
  iso: { azimuth: -135, elevation: Math.atan(Math.SQRT1_2) / radians },
  top: { azimuth: -90, elevation: 90 },
  front: { azimuth: -90, elevation: 0 },
  right: { azimuth: 0, elevation: 0 },
});

export function viewCamera(name: ViewName): OrbitCamera {
  return { ...standardViews[name], zoom: 1, panX: 0, panY: 0 };
}

/** Screen right, screen up and the direction from the model toward the eye. */
export function cameraBasis({ azimuth, elevation }: OrbitCamera): Readonly<{ right: Vec3; up: Vec3; eye: Vec3 }> {
  const sinA = Math.sin(azimuth * radians);
  const cosA = Math.cos(azimuth * radians);
  const sinE = Math.sin(elevation * radians);
  const cosE = Math.cos(elevation * radians);
  return {
    right: [-sinA, cosA, 0],
    up: [-sinE * cosA, -sinE * sinA, cosE],
    eye: [cosE * cosA, cosE * sinA, sinE],
  };
}

export function orbit(camera: OrbitCamera, azimuthDelta: number, elevationDelta: number): OrbitCamera {
  const azimuth = ((camera.azimuth + azimuthDelta + 180) % 360 + 360) % 360 - 180;
  return { ...camera, azimuth, elevation: Math.max(-90, Math.min(90, camera.elevation + elevationDelta)) };
}

export function pan(camera: OrbitCamera, deltaX: number, deltaY: number): OrbitCamera {
  return { ...camera, panX: camera.panX + deltaX, panY: camera.panY + deltaY };
}

/** Zoom about a screen point given in normalized device units, keeping the model point under it fixed. */
export function zoomAt(camera: OrbitCamera, factor: number, x = 0, y = 0): OrbitCamera {
  const zoom = Math.max(minimumZoom, Math.min(maximumZoom, camera.zoom * factor));
  const applied = zoom / camera.zoom;
  return { ...camera, zoom, panX: x - (x - camera.panX) * applied, panY: y - (y - camera.panY) * applied };
}

/**
 * Column-major matrix from model coordinates to clip space. `center` and `radius` describe the
 * model's bounding sphere; depth stays inside the clip volume at every zoom.
 */
export function clipMatrix(camera: OrbitCamera, center: Vec3, radius: number, width: number, height: number): Float32Array {
  const { right, up, eye } = cameraBasis(camera);
  const scale = fitMargin * camera.zoom / radius;
  const sx = scale * Math.min(1, height / width);
  const sy = scale * Math.min(1, width / height);
  const sz = -0.5 / radius;
  const along = (axis: Vec3) => axis[0] * center[0] + axis[1] * center[1] + axis[2] * center[2];
  return new Float32Array([
    right[0] * sx, up[0] * sy, eye[0] * sz, 0,
    right[1] * sx, up[1] * sy, eye[1] * sz, 0,
    right[2] * sx, up[2] * sy, eye[2] * sz, 0,
    camera.panX - along(right) * sx, camera.panY - along(up) * sy, -along(eye) * sz, 1,
  ]);
}

/** Bounding box centre and bounding-sphere radius of interleaved XYZ positions. */
export function modelSphere(positions: Float32Array): Readonly<{ center: Vec3; radius: number }> {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index++) {
    const axis = index % 3;
    const value = positions[index];
    if (value < min[axis]) min[axis] = value;
    if (value > max[axis]) max[axis] = value;
  }
  if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) throw new RangeError("The model has no finite extent.");
  const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  if (!(radius > 0)) throw new RangeError("The model has no finite extent.");
  return { center, radius };
}
