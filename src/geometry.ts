import { splineDomain, splineExtentPoints, splinePoint, type Spline } from "./spline.ts";
import { ellipseExtentPoints, ellipseMidpoint, ellipsePointAt, ellipseQuadrants, ellipseRelativePointAt, isFullEllipse, type Ellipse } from "./ellipse.ts";
import { widthRailCommands } from "./polyline-width-curve.ts";
import { polylineWidthExtentPoints, polylineWidthInk, type WidthInkPatch } from "./polyline-width.ts";
import type { Point, Shape } from "./cad.ts";
import { midpoint } from "./analytic.ts";
import { angleComponents, cardinalAngles, includesArcAngle, normalizeAngle } from "./angles.ts";
import { layoutText } from "./typography.ts";
import { dimensionFramePoints, dimensionLayout, isRadialDimension } from "./dimensions.ts";
import { polylineArcQuadrants, polylineSegments, straightPolyline, type PolylineSegment } from "./polyline.ts";

export type Arc = Extract<Shape, { kind: "arc" }>;
export type ArcOutline = Arc & Readonly<{ start: Point; end: Point }>;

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
  return straightPolyline([start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }], true);
}

function pointOnCircle(center: Point, radius: number, angle: number): Point {
  const direction = angleComponents(angle);
  return { x: center.x + radius * direction.x, y: center.y + radius * direction.y };
}

export function arcPointAt(arc: Arc, parameter: number): Point {
  return pointOnCircle(arc.center, arc.radius, arc.startAngle + arc.sweepAngle * parameter);
}

export function arcEndAngle({ startAngle, sweepAngle }: Arc): number {
  return normalizeAngle(startAngle + sweepAngle);
}

export function arcEndpoints(shape: Arc): readonly [Point, Point] {
  return [arcPointAt(shape, 0), arcPointAt(shape, 1)];
}

function quadrantPositions(shape: Extract<Shape, { kind: "arc" | "circle" }>): readonly Point[] {
  return cardinalAngles.filter(angle => shape.kind !== "arc" || includesArcAngle(shape, angle))
    .map(angle => pointOnCircle(shape.center, shape.radius, angle));
}

function curveExtrema(shape: Extract<Shape, { kind: "arc" | "circle" }>): readonly Point[] {
  return shape.kind === "arc" ? [...arcEndpoints(shape), ...quadrantPositions(shape)] : quadrantPositions(shape);
}

export type OutlinePrimitive =
  | Ellipse
  | Spline
  | Readonly<{ kind: "path"; points: readonly Point[]; closed: boolean; filled?: true }>
  | Readonly<{ kind: "width-ink"; patches: readonly WidthInkPatch[] }>
  | Extract<Shape, { kind: "circle" }>
  | ArcOutline
  | Readonly<{ kind: "glyphs"; paths: ReturnType<typeof layoutText>["paths"] }>
  | Readonly<{ kind: "curve-path"; segments: readonly PolylineSegment[]; closed: boolean }>;

export function shapeOutline(shape: Shape): readonly OutlinePrimitive[] {
  switch (shape.kind) {
    case "line": return [{ kind: "path", points: [shape.start, shape.end], closed: false }];
    case "polyline": {
      const segments = polylineSegments(shape);
      const ink = polylineWidthInk(shape);
      if (ink.length) {
        const outline: OutlinePrimitive[] = [{ kind: "width-ink", patches: ink }];
        for (const [index, segment] of segments.entries()) {
          const width = shape.vertices[index].width;
          if (width && (width.start || width.end)) continue;
          outline.push(segment.kind === "arc" ? { kind: "curve-path", segments: [segment], closed: false }
            : { kind: "path", points: [segment.start, segment.end], closed: false });
        }
        return outline;
      }
      return segments.some(segment => segment.kind === "arc")
        ? [{ kind: "curve-path", segments, closed: shape.closed }]
        : [{ kind: "path", points: shape.vertices.map(vertex => vertex.point), closed: shape.closed }];
    }
    case "circle":
    case "ellipse":
    case "spline": return [shape];
    case "text": return [{ kind: "glyphs", paths: layoutText(shape).paths }];
    case "arc": {
      const [start, end] = arcEndpoints(shape);
      return [{ ...shape, start, end }];
    }
    case "dimension": {
      const layout = dimensionLayout(shape);
      if (layout.kind === "ordinate") return [
        {kind:"path",points:layout.leader,closed:false},
        {kind:"glyphs",paths:layout.label.paths},
      ];
      const { dimensionLine, extensions, arcExtensions, arrows, label } = layout;
      const paths = dimensionLine.kind === "path" ? [dimensionLine.points,...dimensionLine.branches] :
        dimensionLine.kind === "segment" ? [[dimensionLine.start,dimensionLine.end]] : [];
      return [
        ...(dimensionLine.kind === "arc" ? [dimensionLine] : []),
        ...[...paths,...extensions].map((points): OutlinePrimitive => ({kind:"path",points,closed:false})),
        ...arcExtensions,
        ...arrows.map((points): OutlinePrimitive => ({ kind: "path", points, closed: true, filled: true })),
        { kind: "glyphs", paths: label.paths },
      ];
    }
  }
}

export function extentPoints(shape: Shape): readonly Point[] {
  switch (shape.kind) {
    case "line": return [shape.start, shape.end];
    case "ellipse": return ellipseExtentPoints(shape);
    case "spline": return splineExtentPoints(shape);
    case "polyline": return [
      ...polylineWidthExtentPoints(shape),
      ...shape.vertices.map(vertex => vertex.point),
      ...polylineSegments(shape).flatMap(segment => segment.kind === "arc" ? polylineArcQuadrants(segment).map(item => item.point) : []),
    ];
    case "text": {
      const { min, max } = layoutText(shape);
      return [min, max];
    }
    case "dimension": {
      const layout = dimensionLayout(shape);
      if (layout.kind === "ordinate") return [...layout.leader,layout.label.min,layout.label.max];
      const { dimensionLine, extensions, arcExtensions, arrows, label } = layout;
      const lineExtents = dimensionLine.kind === "path" ? [...dimensionLine.points,...dimensionLine.branches.flat()] :
        [dimensionLine.start,dimensionLine.end,...(dimensionLine.kind === "arc" ? quadrantPositions(dimensionLine) : [])];
      return [...lineExtents,...extensions.flat(),
        ...arcExtensions.flatMap(arc=>[arc.start,arc.end,...quadrantPositions(arc)]),...arrows.flat(),label.min,label.max];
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

export function shapeSnapCandidates(shape: Shape): readonly SnapCandidate[] {
  const candidates = (mode: SnapMode, points: readonly Point[]): SnapCandidate[] => points.map(point => ({ mode, point }));
  switch (shape.kind) {
    case "line":
      return [...candidates("endpoint", [shape.start, shape.end]), { mode: "midpoint", point: midpoint(shape.start, shape.end) }];
    case "polyline": {
      const target = candidates("endpoint", shape.vertices.map(vertex => vertex.point));
      for (const segment of polylineSegments(shape)) {
        if (segment.kind === "line") {
          target.push({ mode: "midpoint", point: midpoint(segment.start, segment.end) });
        } else {
          target.push({ mode: "midpoint", point: segment.midpoint }, { mode: "center", point: segment.arc.center });
          target.push(...candidates("quadrant", polylineArcQuadrants(segment).map(item => item.point)));
        }
      }
      return target;
    }
    case "ellipse": {
      const snap = [...candidates("center", [shape.center]), ...candidates("quadrant", ellipseQuadrants(shape))];
      if (!isFullEllipse(shape)) snap.push(
        ...candidates("endpoint", [ellipsePointAt(shape, 0), ellipsePointAt(shape, 1)]),
        { mode: "midpoint", point: ellipseMidpoint(shape) },
      );
      return snap;
    }
    case "spline": {
      const [first, last] = splineDomain(shape);
      return [...(shape.form === "open" ? candidates("endpoint", [splinePoint(shape, first), splinePoint(shape, last)]) : []),
        { mode: "midpoint", point: splinePoint(shape, first / 2 + last / 2) },
        ...candidates("node", shape.fit?.points ?? shape.controlPoints)];
    }
    case "circle":
      return [{ mode: "center", point: shape.center }, ...candidates("quadrant", quadrantPositions(shape))];
    case "arc":
      return [
        { mode: "center", point: shape.center },
        ...candidates("endpoint", arcEndpoints(shape)),
        ...candidates("quadrant", quadrantPositions(shape)),
        { mode: "midpoint", point: arcPointAt(shape, 0.5) },
      ];
    case "text":
      return [{ mode: "insertion", point: shape.position }];
    case "dimension": {
      const layout = dimensionLayout(shape);
      if (layout.kind === "ordinate") {
        return [...candidates("node",layout.sourceNodes),...candidates("endpoint",layout.leader),
          ...candidates("midpoint",layout.leader.slice(1).map((point,index) => midpoint(layout.leader[index],point)))];
      }
      const {dimensionLine} = layout;
      if (dimensionLine.kind === "path") {
        const paths = [dimensionLine.points,...dimensionLine.branches];
        return [...candidates("node",layout.sourceNodes ?? []),...candidates("center",layout.center ? [layout.center] : []),
          ...candidates("endpoint",[...paths.flat(),...layout.arcExtensions.flatMap(arc=>[arc.start,arc.end])]),
          ...candidates("midpoint",[
            ...paths.flatMap(points => points.slice(1).map((point,index)=>midpoint(points[index],point))),
            ...layout.arcExtensions.map(arc=>arcPointAt(arc,0.5)),
          ]),...candidates("quadrant",layout.arcExtensions.flatMap(quadrantPositions))];
      }
      const ends = candidates("endpoint",[dimensionLine.start,dimensionLine.end]);
      if (dimensionLine.kind === "arc") {
        return [...ends,...candidates("node",layout.sourceNodes ?? []),
          ...candidates("center",[dimensionLine.center]),...candidates("midpoint",[arcPointAt(dimensionLine,0.5)]),
          ...candidates("quadrant",quadrantPositions(dimensionLine))];
      }
      if (isRadialDimension(shape)) return [
        ...ends,...candidates("center",[layout.center!]),
        ...candidates("endpoint",[...layout.arrows.map(arrow=>arrow[0]),...layout.arcExtensions.flatMap(arc=>[arc.start,arc.end])]),
        ...candidates("midpoint",layout.arcExtensions.map(arc=>arcPointAt(arc,0.5))),
        ...candidates("quadrant",layout.arcExtensions.flatMap(quadrantPositions)),
      ];
      return [...candidates("node",dimensionFramePoints(shape)),...ends];
    }
  }
}

function svgArcCommand(end: Point, radius: number, signedSweep: number): string {
  return `A ${radius} ${radius} 0 ${Math.abs(signedSweep) > 180 ? 1 : 0} ${signedSweep > 0 ? 0 : 1} ${end.x} ${end.y}`;
}

export function svgArcPath(start: Point, end: Point, radius: number, sweepAngle: number): string {
  return `M ${start.x} ${start.y} ${svgArcCommand(end, radius, sweepAngle)}`;
}

export function svgWidthInkPath(
  patches: readonly WidthInkPatch[], project: (point: Point) => Point,
): string | undefined {
  const contours: string[] = [];
  for (const patch of patches) {
    if (patch.kind === "radial") {
      const { outer, inner, center, clockwise } = patch;
      const start = project(clockwise ? outer.last : outer.first);
      const cap = project(inner ? (clockwise ? inner.first : inner.last) : center!);
      const out = widthRailCommands(outer, !clockwise, project);
      const back = inner ? widthRailCommands(inner, clockwise, project) : "";
      if (out === undefined || back === undefined || ![start.x, start.y, cap.x, cap.y].every(Number.isFinite)) return;
      contours.push(`M ${start.x} ${start.y} ${out} L ${cap.x} ${cap.y} ${back} Z`);
      continue;
    }
    const points = patch.points.map(project);
    if (!points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return;
    const [start, ...rest] = points;
    contours.push(`M ${start.x} ${start.y} ${rest.map(({ x, y }) => `L ${x} ${y}`).join(" ")} Z`);
  }
  return contours.join(" ");
}

export function svgCurvePath(
  outline: Extract<OutlinePrimitive, { kind: "curve-path" }>, project: (point: Point) => Point, scale: number,
): string | undefined {
  const first = project(outline.segments[0].start);
  if (![first.x, first.y].every(Number.isFinite)) return;
  const commands = [`M ${first.x} ${first.y}`];
  for (const segment of outline.segments) {
    const last = project(segment.end);
    if (![last.x, last.y].every(Number.isFinite)) return;
    if (segment.kind === "line") {
      commands.push(`L ${last.x} ${last.y}`);
    } else {
      const r = segment.arc.radius * scale;
      if (!Number.isFinite(r) || r <= 0) return;
      commands.push(svgArcCommand(last, r, Math.sign(segment.bulge) * segment.arc.sweepAngle));
    }
  }
  if (outline.closed) commands.push("Z");
  return commands.join(" ");
}


export function svgEllipsePath(ellipse: Ellipse, project: (point: Point) => Point, scale: number): string | undefined {
  const major = Math.hypot(ellipse.majorAxis.x, ellipse.majorAxis.y) * scale;
  const minor = major * ellipse.ratio;
  const rotation = -Math.atan2(ellipse.majorAxis.y, ellipse.majorAxis.x) * (180 / Math.PI);
  const center = project(ellipse.center);
  const screenAt = (fraction: number): Point => {
    const local = ellipseRelativePointAt(ellipse, fraction);
    return { x: center.x + local.x * scale, y: center.y - local.y * scale };
  };
  const start = screenAt(0);
  const end = screenAt(isFullEllipse(ellipse) ? 0.5 : 1);
  if (![start.x, start.y, end.x, end.y, major, minor].every(Number.isFinite) || minor <= 0) return;
  const prefix = `M ${start.x} ${start.y} A ${major} ${minor} ${rotation}`;
  if (isFullEllipse(ellipse)) {
    return `${prefix} 0 0 ${end.x} ${end.y} A ${major} ${minor} ${rotation} 0 0 ${start.x} ${start.y} Z`;
  }
  return `${prefix} ${ellipse.sweepParameter > Math.PI ? 1 : 0} 0 ${end.x} ${end.y}`;
}
