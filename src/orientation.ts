import { normalizeAngle } from "./angles.ts";

export type Handedness = 1 | -1;

export const combineHandedness = (a: Handedness, b: Handedness): Handedness => a === b ? 1 : -1;

export const mapOrientation = (rotation: number, handedness: Handedness, direction: number): number =>
  normalizeAngle(rotation + handedness * direction);

export function signedBasis(rotation: number, xSign: number, ySign: number) {
  return { rotation: normalizeAngle(rotation + (xSign < 0 ? 180 : 0)),
    handedness: (xSign < 0) === (ySign < 0) ? 1 as const : -1 as const };
}
