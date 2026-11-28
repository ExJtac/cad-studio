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

export function includesArcAngle(arc: Arc, angle: number): boolean {
  return normalizeAngle(angle - arc.startAngle) <= arc.sweepAngle;
}

function quadrantPositions(shape: Extract<Shape, { kind: "arc" | "circle" }>): readonly Point[] {
  return quadrants.filter(angle => shape.kind !== "arc" || includesArcAngle(shape, angle))
    .map(angle => pointOnCircle(shape.center, shape.radius, angle));
}

function curveExtrema(shape: Extract<Shape, { kind: "arc" | "circle" }>): readonly Point[] {
  return shape.kind === "arc" ? [...arcEndpoints(shape), ...quadrantPositions(shape)] : quadrantPositions(shape);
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

export type SnapMode = "endpoint" | "midpoint" | "center" | "quadrant" | "insertion" | "node";
export type SnapCandidate = Readonly<{ mode: SnapMode; point: Point }>;

export const snapModeLabels: Readonly<Record<SnapMode, string>> = {
  endpoint: "Endpoint", midpoint: "Midpoint", center: "Center", quadrant: "Quadrant", insertion: "Insertion", node: "Node",
};

function midpoint(a: Point, b: Point): Point {
  const half = (start: number, end: number) => {
    const delta = end - start;
    return Number.isFinite(delta) ? start + delta / 2 : start / 2 + end / 2;
  };
  return { x: half(a.x, b.x), y: half(a.y, b.y) };
}

export function shapeSnapCandidates(shape: Shape): readonly SnapCandidate[] {
  const candidates = (mode: SnapMode, points: readonly Point[]): SnapCandidate[] => points.map(point => ({ mode, point }));
  switch (shape.kind) {
    case "line":
      return [...candidates("endpoint", [shape.start, shape.end]), { mode: "midpoint", point: midpoint(shape.start, shape.end) }];
    case "polyline": {
      const target = candidates("endpoint", shape.points);
      const segments = shape.closed ? shape.points.length : shape.points.length - 1;
      for (let index = 0; index < segments; index++) {
        target.push({ mode: "midpoint", point: midpoint(shape.points[index], shape.points[(index + 1) % shape.points.length]) });
      }
      return target;
    }
    case "circle":
      return [{ mode: "center", point: shape.center }, ...candidates("quadrant", quadrantPositions(shape))];
    case "arc":
      return [
        { mode: "center", point: shape.center },
        ...candidates("endpoint", arcEndpoints(shape)),
        ...candidates("quadrant", quadrantPositions(shape)),
        { mode: "midpoint", point: pointOnCircle(shape.center, shape.radius, normalizeAngle(shape.startAngle + shape.sweepAngle / 2)) },
      ];
    case "text":
      return [{ mode: "insertion", point: shape.position }];
    case "dimension":
      return [...candidates("node", [shape.start, shape.end]), ...candidates("endpoint", dimensionLayout(shape).line)];
  }
}

export function svgArcPath(start: Point, end: Point, radius: number, sweepAngle: number): string {
  return `M ${start.x} ${start.y} A ${radius} ${radius} 0 ${sweepAngle > 180 ? 1 : 0} 0 ${end.x} ${end.y}`;
}
