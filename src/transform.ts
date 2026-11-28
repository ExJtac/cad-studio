import { ellipsePointAt, isFullEllipse, normalizeEllipseParameter } from "./ellipse.ts";
import { alongAxis } from "./analytic.ts";
import { angleComponents, normalizeAngle, readableAngle } from "./angles.ts";
import type { Entity, Point, PrimitiveEntity } from "./cad.ts";
import { dimensionLayout } from "./dimensions.ts";
import { arcEndAngle, arcPointAt } from "./geometry.ts";
import { reflectionPrecision, reflectionPrecisionError, type ReflectionFrame } from "./reflection.ts";
import { layoutText } from "./typography.ts";

export function transformPrimitive(
  item: PrimitiveEntity, project: (position: Point) => Point, factor = 1, angle = 0, reflection?: ReflectionFrame,
): PrimitiveEntity {
  const mapAngle = reflection?.angle ?? ((direction: number) => normalizeAngle(direction + angle));
  switch (item.kind) {
    case "line": {
      const start = project(item.start);
      const end = project(item.end);
      reflection?.verifySegment(item.start, item.end, start, end);
      return { ...item, start, end };
    }
    case "polyline": {
      const vertices = item.vertices.map(vertex => ({
        point: project(vertex.point), bulge: reflection ? -vertex.bulge || 0 : vertex.bulge,
      }));
      if (reflection) {
        const count = item.closed ? vertices.length : vertices.length - 1;
        for (let i = 0; i < count; i++) {
          const next = (i + 1) % vertices.length;
          reflection.verifySegment(item.vertices[i].point, item.vertices[next].point, vertices[i].point, vertices[next].point);
        }
      }
      return { ...item, vertices };
    }
    case "ellipse": {
      const { x, y } = item.majorAxis;
      const { x: cos, y: sin } = angleComponents(angle);
      const majorAxis = reflection ? reflection.vector(item.majorAxis) : {
        x: factor * (x * cos - y * sin), y: factor * (x * sin + y * cos),
      };
      const ellipse = {
        ...item, center: project(item.center), majorAxis,
        startParameter: reflection && !isFullEllipse(item)
          ? normalizeEllipseParameter(-item.startParameter - item.sweepParameter) : item.startParameter,
      };
      if (reflection) {
        const tolerance = item.ratio * Math.hypot(x, y) * reflectionPrecision;
        for (const fraction of [0, 0.25, 0.5, 1]) {
          const expected = reflection.sample(ellipsePointAt(item, fraction));
          const actual = ellipsePointAt(ellipse, 1 - fraction);
          if (Math.hypot(actual.x - expected.x, actual.y - expected.y) > tolerance) throw new Error(reflectionPrecisionError);
        }
      }
      return ellipse;
    }
    case "circle": return { ...item, center: project(item.center), radius: item.radius * factor };
    case "text": {
      let position = project(item.position);
      let rotation = mapAngle(item.rotation);
      if (reflection) {
        const { advance } = layoutText(item);
        const oldEnd = alongAxis(item.position, angleComponents(item.rotation), advance);
        const reflectedEnd = reflection.sample(oldEnd);
        const readable = readableAngle(rotation);
        const opposite = readable !== rotation;
        const expectedEnd = opposite ? position : reflectedEnd;
        if (opposite) position = reflectedEnd;
        rotation = readable;
        const actualEnd = alongAxis(position, angleComponents(rotation), advance);
        const length = Math.hypot(actualEnd.x - position.x, actualEnd.y - position.y);
        if (Math.abs(length / advance - 1) > reflectionPrecision ||
            Math.hypot(actualEnd.x - expectedEnd.x, actualEnd.y - expectedEnd.y) > advance * reflectionPrecision) {
          throw new Error(reflectionPrecisionError);
        }
      }
      return { ...item, position, rotation, height: item.height * factor };
    }
    case "dimension": {
      const changed = { start: project(item.start), end: project(item.end), placement: project(item.placement), textHeight: item.textHeight * factor };
      const result = item.mode === "linear" ? { ...item, ...changed, angle: mapAngle(item.angle) % 180 } : { ...item, ...changed };
      if (reflection && Math.abs(dimensionLayout(result).measurement / dimensionLayout(item).measurement - 1) > reflectionPrecision) {
        throw new Error(reflectionPrecisionError);
      }
      return result;
    }
    case "arc": {
      const arc = {
        ...item, center: project(item.center), radius: item.radius * factor,
        startAngle: mapAngle(reflection ? arcEndAngle(item) : item.startAngle),
      };
      if (reflection) {
        const span = item.radius * (item.sweepAngle < 180 ? Math.sin(item.sweepAngle * Math.PI / 360) : 1);
        for (const parameter of [0, 0.5, 1]) {
          const expected = reflection.sample(arcPointAt(item, parameter));
          const actual = arcPointAt(arc, 1 - parameter);
          if (Math.hypot(actual.x - expected.x, actual.y - expected.y) > span * reflectionPrecision) {
            throw new Error(reflectionPrecisionError);
          }
        }
      }
      return arc;
    }
  }
}

export function transformEntity(
  item: Entity, project: (position: Point) => Point, factor = 1, angle = 0,
): Entity {
  if (item.kind !== "insert") return transformPrimitive(item, project, factor, angle);
  return { ...item, position: project(item.position), scale: item.scale * factor,
    rotation: normalizeAngle(item.rotation + angle) };
}
