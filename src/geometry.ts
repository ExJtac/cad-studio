import type { Point, Shape } from "./cad.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import { layoutText } from "./typography.ts";
import { dimensionLayout } from "./dimensions.ts";

export type Arc = Extract<Shape, { kind: "arc" }>;

export function samePoint(a: Point, b: Point) {
  return a.x === b.x && a.y === b.y;
}

export function direction(from: Point, to: Point): number {
  if (samePoint(from, to)) throw new Error("Direction needs two distinct points.");
  return normalizeAngle(Math.atan2(to.y - from.y, to.x - from.x) * 180 / Math.PI);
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

export type OutlinePrimitive =
  | Readonly<{ kind: "path"; points: readonly Point[]; closed: boolean; filled?: true }>
  | Extract<Shape, { kind: "circle" }>
  | (Arc & Readonly<{ start: Point; end: Point }>)
  | Readonly<{ kind: "glyphs"; paths: ReturnType<typeof layoutText>["paths"] }>;

export function shapeOutline(shape: Shape): readonly OutlinePrimitive[] {
  switch (shape.kind) {
    case "line": return [{ kind: "path", points: [shape.start, shape.end], closed: false }];
    case "polyline": return [{ kind: "path", points: shape.points, closed: shape.closed }];
    case "circle": return [shape];
    case "text": return [{ kind: "glyphs", paths: layoutText(shape).paths }];
    case "arc": {
      const [start, end] = arcEndpoints(shape);
      return [{ ...shape, start, end }];
    }
    case "dimension": {
      const { line, extensions, arrows, label } = dimensionLayout(shape);
      return [
        ...[line, ...extensions].map((points): OutlinePrimitive => ({ kind: "path", points, closed: false })),
        ...arrows.map((points): OutlinePrimitive => ({ kind: "path", points, closed: true, filled: true })),
        { kind: "glyphs", paths: label.paths },
      ];
    }
  }
}

export function extentPoints(shape: Shape): readonly Point[] {
  switch (shape.kind) {
    case "line": return [shape.start, shape.end];
    case "polyline": return shape.points;
    case "text": {
      const { min, max } = layoutText(shape);
      return [min, max];
    }
    case "dimension": {
      const { line, extensions, arrows, label } = dimensionLayout(shape);
      return [...line, ...extensions.flat(), ...arrows.flat(), label.min, label.max];
    }
    case "circle":
    case "arc": return curveExtrema(shape);
  }
}

export function shapeSnapPoints(shape: Shape): readonly Point[] {
  if (shape.kind === "circle" || shape.kind === "arc") return [shape.center, ...curveExtrema(shape)];
  if (shape.kind === "text") return [shape.position];
  if (shape.kind === "dimension") return [shape.start, shape.end, ...dimensionLayout(shape).line];
  return extentPoints(shape);
}

export function svgArcPath(start: Point, end: Point, radius: number, sweepAngle: number): string {
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${sweepAngle > 180 ? 1 : 0} 0 ${end.x} ${end.y}`;
}
