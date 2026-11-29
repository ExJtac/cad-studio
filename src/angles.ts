import type { Point } from "./cad.ts";

export const cardinalAngles = [0, 90, 180, 270] as const;

export function normalizeAngle(degrees: number): number {
  const remainder = degrees % 360;
  const angle = remainder < 0 ? remainder + 360 : remainder;
  return angle === 360 || angle === 0 ? 0 : angle;
}

export function includesArcAngle(arc: Readonly<{startAngle: number; sweepAngle: number}>, angle: number): boolean {
  return normalizeAngle(angle - arc.startAngle) <= arc.sweepAngle;
}

export function angleComponents(degrees: number): Point {
  // Reduce around the nearest cardinal direction before converting to
  // radians. In particular a tiny negative angle must not round to 360°.
  const remainder = degrees % 360;
  const turn = Math.round(remainder / 90);
  const quadrant = (turn + 4) % 4;
  const offset = remainder - 90 * turn;
  if (!offset) {
    switch (quadrant) {
      case 0: return { x: 1, y: 0 };
      case 1: return { x: 0, y: 1 };
      case 2: return { x: -1, y: 0 };
      case 3: return { x: 0, y: -1 };
    }
  }
  const radians = offset * (Math.PI / 180);
  const diagonal = Math.abs(offset) === 45;
  const cos = diagonal ? Math.SQRT1_2 : Math.cos(radians);
  const sin = diagonal ? Math.sign(offset) * Math.SQRT1_2 : Math.sin(radians);
  switch (quadrant) {
    case 0: return { x: cos, y: sin };
    case 1: return { x: -sin, y: cos };
    case 2: return { x: -cos, y: -sin };
    default: return { x: sin, y: -cos };
  }
}

export function readableAngle(degrees: number): number {
  const angle = normalizeAngle(degrees);
  return angle > 90 && angle <= 270 ? normalizeAngle(angle + 180) : angle;
}
