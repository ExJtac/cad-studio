// OCCT's linear confusion tolerance is 1e-7 in the model units.
const minimumFeature = 1e-6;
const maximumDimension = 1e6;
const minimumAngle = 1e-4;
const vector = ([x, y, z]) => ({ x, y, z });
const axis = { point: vector([0, 0, 0]), direction: vector([0, 0, 1]) };

export function revolveInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Supply the inner radius, outer radius, height and sweep angle.');
  }
  const { innerRadius, outerRadius, height, angleDegrees, probes = [] } = input;
  if (![innerRadius, outerRadius, height, angleDegrees].every(value => typeof value === 'number')) {
    throw new TypeError('The radii, height and sweep angle must be numbers.');
  }
  if (![innerRadius, outerRadius, height, angleDegrees].every(Number.isFinite)) {
    throw new RangeError('The radii, height and sweep angle must be finite.');
  }
  if (innerRadius < minimumFeature || outerRadius - innerRadius < minimumFeature ||
      height < minimumFeature || outerRadius > maximumDimension || height > maximumDimension) {
    throw new RangeError('Use a positive inner radius, wall thickness and height of at least 0.000001, with outer radius and height at most 1000000.');
  }
  if (angleDegrees < minimumAngle || (angleDegrees > 360 - minimumAngle && angleDegrees !== 360)) {
    throw new RangeError('Use a sweep from 0.0001 to 359.9999 degrees, or a full 360 degrees.');
  }
  if (!Array.isArray(probes) || probes.length > 128 || !Array.from(probes).every(point =>
    Array.isArray(point) && point.length === 3 && Array.from(point).every(Number.isFinite))) {
    throw new TypeError('Supply up to 128 probe points, each with three finite coordinates.');
  }
  return { innerRadius, outerRadius, height, angleDegrees, probes };
}

/** Sweep the closed radial section about +Z and copy out measurements before releasing all handles. */
export function measureRevolve(kernel, { innerRadius, outerRadius, height, angleDegrees, probes }) {
  const mark = kernel.checkpoint();
  let result;
  try {
    const rectangle = kernel.makeRectangle(outerRadius - innerRadius, height);
    // Map the planar face from (u,v,0) to (innerRadius+u,0,v).
    const profile = kernel.located(rectangle, [
      1, 0, 0, innerRadius,
      0, 0, -1, 0,
      0, 1, 0, 0,
    ]);
    const solid = kernel.revolve(profile, axis, angleDegrees === 360 ? 2 * Math.PI : angleDegrees * (Math.PI / 180));
    const valid = kernel.isValid(solid);
    const solidCount = kernel.subShapeCount(solid, 'solid');
    const faceCount = kernel.subShapeCount(solid, 'face');
    const volume = kernel.getVolume(solid);
    const surfaceArea = kernel.getSurfaceArea(solid);
    const { x, y, z } = kernel.getCenterOfMass(solid);
    const centerOfMass = [x, y, z];
    if (!valid || solidCount !== 1 || faceCount !== (angleDegrees === 360 ? 4 : 6) ||
        !Number.isFinite(volume) || volume <= 0 || !Number.isFinite(surfaceArea) || surfaceArea <= 0 ||
        !centerOfMass.every(Number.isFinite)) {
      throw new Error('OCCT did not produce a valid measurable bushing solid for this profile and sweep.');
    }
    result = {
      valid, solidCount, faceCount, volume, surfaceArea, centerOfMass,
      containsPoints: probes.map(point => kernel.containsPoint(solid, vector(point))),
    };
  } finally {
    kernel.releaseSince(mark);
  }
  return { ...result, shapeCount: kernel.shapeCount, heapBytes: kernel.getRawModule().HEAPU32.buffer.byteLength };
}
