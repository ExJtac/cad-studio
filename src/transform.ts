import { transformRadialSource } from "./radial-source.ts";
import { ellipsePointAt, isFullEllipse, normalizeEllipseParameter } from "./ellipse.ts";
import { alongAxis } from "./analytic.ts";
import { angleComponents, readableAngle } from "./angles.ts";
import { combineHandedness, mapOrientation, type Handedness } from "./orientation.ts";
import type { Entity, Point, PrimitiveEntity } from "./cad.ts";
import { dimensionFramePoints, dimensionLayout, isRadialDimension, retainedDimensionValue } from "./dimensions.ts";
import { polylineWidthOffsets, scalePolylineWidth } from "./polyline-width.ts";
import { arcEndAngle, arcPointAt, samePoint } from "./geometry.ts";
import { reflectionPrecision, reflectionPrecisionError, type ReflectionFrame } from "./reflection.ts";
import { layoutText, textFramePoints } from "./typography.ts";

export function transformPrimitive(
  item: PrimitiveEntity, project: (position: Point) => Point, factor = 1, angle = 0, handedness: Handedness = 1, reflection?: ReflectionFrame, mirrorText = true,
): PrimitiveEntity {
  const mapAngle = reflection?.angle ?? ((direction: number) => mapOrientation(angle, handedness, direction));
  const reversed = handedness === -1;
  switch (item.kind) {
    case "line": {
      const start = project(item.start);
      const end = project(item.end);
      reflection?.verifySegment(item.start, item.end, start, end);
      return { ...item, start, end };
    }
    case "polyline": {
      const vertices = item.vertices.map(vertex => {
        const width = vertex.width && (factor === 1 ? vertex.width : scalePolylineWidth(vertex.width, factor));
        return {
          point: project(vertex.point), bulge: reversed ? -vertex.bulge || 0 : vertex.bulge,
          ...(width ? { width } : {}),
        };
      });
      const polyline = { ...item, vertices };
      if (reflection) {
        const count = item.closed ? vertices.length : vertices.length - 1;
        for (let i = 0; i < count; i++) {
          const next = (i + 1) % vertices.length;
          reflection.verifySegment(item.vertices[i].point, item.vertices[next].point, vertices[i].point, vertices[next].point);
        }
        const offsets = polylineWidthOffsets(polyline);
        for (const [index, source] of polylineWidthOffsets(item).entries()) {
          const placed = offsets[index];
          reflection.verifySegment(source.center, source.left, placed.center, placed.right);
          reflection.verifySegment(source.center, source.right, placed.center, placed.left);
        }
      }
      return polyline;
    }
    case "spline": {
      const { x: cos, y: sin } = angleComponents(angle);
      const vector = (point: Point): Point => reflection ? reflection.vector(point) : {
        x: factor * (point.x * cos - handedness * point.y * sin),
        y: factor * (point.x * sin + handedness * point.y * cos),
      };
      const controlPoints = item.controlPoints.map(project);
      for (let i = 1; i < controlPoints.length; i++) {
        reflection?.verifySegment(item.controlPoints[i - 1], item.controlPoints[i], controlPoints[i - 1], controlPoints[i]);
        if (!samePoint(item.controlPoints[i - 1], item.controlPoints[i]) && samePoint(controlPoints[i - 1], controlPoints[i])) {
          throw new Error("The transform cannot preserve the spline control frame at available coordinate precision.");
        }
      }
      const fit = item.fit && {
        ...item.fit, points: item.fit.points.map(project), tolerance: item.fit.tolerance * factor,
        ...(item.fit.startTangent ? { startTangent: vector(item.fit.startTangent) } : {}),
        ...(item.fit.endTangent ? { endTangent: vector(item.fit.endTangent) } : {}),
        ...(item.fit.seamTangent ? { seamTangent: vector(item.fit.seamTangent) } : {}),
      };
      const exchange = item.exchange && {
        ...item.exchange, fitPoints: item.exchange.fitPoints.map(project),
        ...(item.exchange.fitTolerance !== undefined ? { fitTolerance: item.exchange.fitTolerance * factor } : {}),
        ...(item.exchange.controlTolerance !== undefined ? { controlTolerance: item.exchange.controlTolerance * factor } : {}),
        ...(item.exchange.startTangent ? { startTangent: vector(item.exchange.startTangent) } : {}),
        ...(item.exchange.endTangent ? { endTangent: vector(item.exchange.endTangent) } : {}),
      };
      return { ...item, controlPoints, ...(fit ? { fit } : {}), ...(exchange ? { exchange } : {}) };
    }
    case "ellipse": {
      const { x, y } = item.majorAxis;
      const { x: cos, y: sin } = angleComponents(angle);
      const majorAxis = reflection ? reflection.vector(item.majorAxis) : {
        x: factor * (x * cos - handedness * y * sin), y: factor * (x * sin + handedness * y * cos),
      };
      const ellipse = {
        ...item, center: project(item.center), majorAxis,
        startParameter: reversed && !isFullEllipse(item)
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
      if (reflection && !mirrorText) {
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
      const ink = reflection && !mirrorText ? item.handedness : combineHandedness(handedness, item.handedness);
      const result = { ...item, position, rotation, height: item.height * factor, handedness: ink };
      if (reflection && mirrorText) {
        const placed = textFramePoints(result);
        for (const [index, source] of textFramePoints(item).entries()) {
          reflection.verifySegment(item.position, source, result.position, placed[index]);
        }
      }
      return result;
    }
    case "dimension": {
      if (item.mode === "ordinate") {
        const scaleLocal = ({x,y}: Point): Point => ({x:x*factor,y:y*factor});
        const result = {...item,textHeight:item.textHeight*factor,
          datum:{origin:project(item.datum.origin),rotation:mapAngle(item.datum.rotation),
            handedness:combineHandedness(handedness,item.datum.handedness)},
          localFeature:scaleLocal(item.localFeature),localLeader:scaleLocal(item.localLeader)};
        const before = dimensionLayout(item);
        const after = dimensionLayout(result);
        for (const axis of ["x","y"] as const) {
          if (!retainedDimensionValue(before.localFeature[axis],after.localFeature[axis],factor,reflectionPrecision) ||
              !retainedDimensionValue(before.localLeader[axis],after.localLeader[axis],factor,reflectionPrecision)) {
            throw new Error("The transform cannot preserve the ordinate coordinates at available precision.");
          }
        }
        // Register both projected source points with block correspondence.
        // Otherwise a nearby unrelated member can collapse onto an ordinate
        // anchor even when the annotation remains valid on its own.
        for (const index of [0,before.leader.length-1]) {
          const source = before.leader[index];
          const expected = project(source);
          const target = index === 0 ? after.leader[0] : after.leader.at(-1)!;
          const span = Math.hypot(source.x-item.datum.origin.x,source.y-item.datum.origin.y)*factor;
          const error = Math.hypot(target.x-expected.x,target.y-expected.y);
          if (!Number.isFinite(span) || !(error <= span*reflectionPrecision)) {
            throw new Error("The transform cannot preserve the ordinate placement at available precision.");
          }
        }
        if (reflection) {
          for (const [index,point] of before.leader.slice(1).entries()) {
            reflection.verifySegment(before.leader[index],point,after.leader[index],after.leader[index+1]);
          }
        }
        return result;
      }
      if (item.mode === "jogged-radius") {
        const scale = (value: number, parity = 1): number => {
          const scaled = value*factor*parity;
          if (!Number.isFinite(scaled) || (value !== 0 && scaled === 0)) {
            throw new Error("The transform cannot preserve the jogged radius at this coordinate precision.");
          }
          return scaled;
        };
        const local = ({x,y}: Point): Point => ({x:scale(x),y:scale(y,handedness)});
        const result = {...item,textHeight:item.textHeight*factor,
          source:transformRadialSource(item.source,project,mapAngle,factor,handedness),
          aimAngle:mapAngle(item.aimAngle),aimDistance:scale(item.aimDistance),
          localOverride:local(item.localOverride),localJog:local(item.localJog),
          jogSide:combineHandedness(handedness,item.jogSide),extension:{...item.extension,gap:scale(item.extension.gap)}};
        const before = dimensionLayout(item), after = dimensionLayout(result);
        if (!retainedDimensionValue(before.measurement,after.measurement,factor,reflectionPrecision)) {
          throw new Error("The transform cannot preserve the jogged radius at this coordinate precision.");
        }
        const old = before.jog!, next = after.jog!;
        for (const key of ["overrideCenter","rim","midpoint","placement","jogPick"] as const) {
          const expected = project(old[key]);
          const reference = Math.hypot(old[key].x-old.trueCenter.x,old[key].y-old.trueCenter.y)*factor;
          const error = Math.hypot(next[key].x-expected.x,next[key].y-expected.y);
          if (!(error <= reference*reflectionPrecision)) {
            throw new Error("The transform cannot preserve the jogged radius placement at this coordinate precision.");
          }
        }
        return result;
      }
      const changed = {placement:project(item.placement),textHeight:item.textHeight*factor};
      let result: typeof item;
      if (item.mode === "angular") {
        const {source} = item;
        if (source.kind === "points") {
          result = {...item,...changed,source:{kind:"points",vertex:project(source.vertex),first:project(source.first),second:project(source.second)}};
        } else if (source.kind === "circle-angle") {
          result = {...item,...changed,source:{...source,center:project(source.center),radius:source.radius*factor,
            firstAngle:mapAngle(source.firstAngle),second:project(source.second)}};
        } else if (source.kind === "line-pair") {
          const segment = ({start,end}: typeof source.first) => ({start:project(start),end:project(end)});
          result = {...item,...changed,source:{kind:"line-pair",first:segment(source.first),second:segment(source.second)}};
        } else {
          result = {...item,...changed,source:transformRadialSource(source,project,mapAngle,factor,handedness)};
        }
      } else if (item.mode === "arc-length") {
        result = {...item,...changed,source:transformRadialSource(item.source,project,mapAngle,factor,handedness)};
      } else if (isRadialDimension(item)) {
        result = {...item,...changed,source:transformRadialSource(item.source,project,mapAngle,factor,handedness),
          extension:{...item.extension,gap:item.extension.gap*factor}};
      } else {
        result = {...item,...changed,start:project(item.start),end:project(item.end),
          ...(item.mode === "linear" ? {angle:mapAngle(item.angle)%180} : {})};
      }
      if (reflection && "source" in item) {
        const [oldCenter,...oldPoints] = dimensionFramePoints(item);
        const [newCenter,...newPoints] = dimensionFramePoints(result);
        reflection.verifySegment(oldCenter,item.placement,newCenter,result.placement);
        for (const [index,point] of oldPoints.entries()) {
          const target = newPoints[index];
          if (samePoint(oldCenter,point)) {
            if (!samePoint(newCenter,target)) throw new Error(reflectionPrecisionError);
          } else reflection.verifySegment(oldCenter,point,newCenter,target);
        }
        if (item.mode === "angular" && result.mode === "angular" &&
            item.source.kind === "line-pair" && result.source.kind === "line-pair") {
          for (const operand of ["first","second"] as const) {
            const original = item.source[operand];
            const mapped = result.source[operand];
            reflection.verifySegment(original.start,original.end,mapped.start,mapped.end);
          }
        }
      }
      if (reflection || item.mode === "angular" || item.mode === "arc-length") {
        const before = dimensionLayout(item);
        const after = dimensionLayout(result);
        const precisionError = reflection ? reflectionPrecisionError : "The transform cannot preserve the dimension at this coordinate precision.";
        if (!retainedDimensionValue(before.measurement,after.measurement,before.measurementUnit === "degrees" ? 1 : factor,reflectionPrecision)) throw new Error(precisionError);
        if (before.dimensionLine.kind === "arc" && after.dimensionLine.kind === "arc") {
          const expected = angleComponents(mapAngle(before.dimensionLine.startAngle+before.dimensionLine.sweepAngle/2));
          const actual = angleComponents(after.dimensionLine.startAngle+after.dimensionLine.sweepAngle/2);
          if (Math.hypot(actual.x-expected.x,actual.y-expected.y) > reflectionPrecision) throw new Error(precisionError);
        }
      }
      return result;
    }
    case "arc": {
      const arc = {
        ...item, center: project(item.center), radius: item.radius * factor,
        startAngle: mapAngle(reversed ? arcEndAngle(item) : item.startAngle),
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
  handedness: Handedness = 1, reflection?: ReflectionFrame, mirrorText = true,
): Entity {
  if (item.kind !== "insert") return transformPrimitive(item, project, factor, angle, handedness, reflection, mirrorText);
  return { ...item, position: project(item.position), scale: item.scale * factor,
    rotation: reflection ? reflection.angle(item.rotation) : mapOrientation(angle, handedness, item.rotation),
    handedness: combineHandedness(handedness, item.handedness) };
}
