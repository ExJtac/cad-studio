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
  const angle = normalizeAngle(degrees);
  switch (angle) {
    case 0: return { x: 1, y: 0 };
    case 45: return { x: Math.SQRT1_2, y: Math.SQRT1_2 };
    case 90: return { x: 0, y: 1 };
    case 135: return { x: -Math.SQRT1_2, y: Math.SQRT1_2 };
    case 180: return { x: -1, y: 0 };
    case 225: return { x: -Math.SQRT1_2, y: -Math.SQRT1_2 };
    case 270: return { x: 0, y: -1 };
    case 315: return { x: Math.SQRT1_2, y: -Math.SQRT1_2 };
    default: {
      const radians = angle * (Math.PI / 180);
      return { x: Math.cos(radians), y: Math.sin(radians) };
    }
  }
}

export function readableAngle(degrees: number): number {
  const angle = normalizeAngle(degrees);
  return angle > 90 && angle <= 270 ? normalizeAngle(angle + 180) : angle;
}
