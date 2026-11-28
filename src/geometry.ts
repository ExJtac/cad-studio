import type { Point, Shape } from "./cad.ts";

export type Arc = Extract<Shape, { kind: "arc" }>;

export function samePoint(a: Point, b: Point) {
  return a.x === b.x && a.y === b.y;
}

export function normalizeAngle(degrees: number): number {
  const remainder = degrees % 360;
  const angle = remainder < 0 ? remainder + 360 : remainder;
  return angle === 360 || angle === 0 ? 0 : angle;
}

export function direction(from: Point, to: Point): number {
  if (samePoint(from, to)) throw new Error("Direction needs two distinct points.");
  return normalizeAngle(Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI);
}

export function angleComponents(degrees: number): Point {
  const angle = normalizeAngle(degrees);
  switch (angle) {
    case 0: return { x: 1, y: 0 };
    case 90: return { x: 0, y: 1 };
    case 180: return { x: -1, y: 0 };
    case 270: return { x: 0, y: -1 };
    default: {
      const radians = angle * (Math.PI / 180);
      return { x: Math.cos(radians), y: Math.sin(radians) };
    }
  }
}

export function arcFromAngles(center: Point, radius: number, start: number, end: number): Arc {
  const startAngle = normalizeAngle(start);
  const sweepAngle = normalizeAngle(normalizeAngle(end) - startAngle);
  return { kind: "arc", center, radius, startAngle, sweepAngle };
}

export function rectangleShape(start: Point, end: Point): Extract<Shape, { kind: "polyline" }> {
  if (start.x === end.x || start.y === end.y) throw new Error("Degenerate rectangle.");
  return {
    kind: "polyline", closed: true,
    points: [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }],
  };
}

function pointOnCircle(center: Point, radius: number, angle: number): Point {
  const direction = angleComponents(angle);
  return { x: center.x + radius * direction.x, y: center.y + radius * direction.y };
}

const quadrants = [0, 90, 180, 270];

export function arcEndAngle({ startAngle, sweepAngle }: Arc): number {
  return normalizeAngle(startAngle + sweepAngle);
}

export function arcEndpoints(shape: Arc): readonly [Point, Point] {
  return [pointOnCircle(shape.center, shape.radius, shape.startAngle), pointOnCircle(shape.center, shape.radius, arcEndAngle(shape))];
}

function curveExtrema(shape: Extract<Shape, { kind: "arc" | "circle" }>): readonly Point[] {
  const points = shape.kind === "arc" ? [...arcEndpoints(shape)] : [];
  for (const angle of quadrants) {
    if (shape.kind === "arc" && normalizeAngle(angle - shape.startAngle) > shape.sweepAngle) continue;
    const point = pointOnCircle(shape.center, shape.radius, angle);
    if (!points.some(existing => samePoint(existing, point))) points.push(point);
  }
  return points;
}

type ShapeOutline =
  | Readonly<{ kind: "path"; points: readonly Point[]; closed: boolean }>
  | Extract<Shape, { kind: "circle" }>
  | (Arc & Readonly<{ start: Point; end: Point }>);

export function shapeOutline(shape: Shape): ShapeOutline {
  switch (shape.kind) {
    case "line": return { kind: "path", points: [shape.start, shape.end], closed: false };
    case "polyline": return { kind: "path", points: shape.points, closed: shape.closed };
    case "circle": return shape;
    case "arc": {
      const [start, end] = arcEndpoints(shape);
      return { ...shape, start, end };
    }
  }
}

export function extentPoints(shape: Shape): readonly Point[] {
  switch (shape.kind) {
    case "line": return [shape.start, shape.end];
    case "polyline": return shape.points;
    case "circle":
    case "arc": return curveExtrema(shape);
  }
}

export function shapeSnapPoints(shape: Shape): readonly Point[] {
  return shape.kind === "circle" || shape.kind === "arc" ? [shape.center, ...curveExtrema(shape)] : extentPoints(shape);
}

export function svgArcPath(start: Point, end: Point, radius: number, sweepAngle: number): string {
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${sweepAngle > 180 ? 1 : 0} 0 ${end.x} ${end.y}`;
}
