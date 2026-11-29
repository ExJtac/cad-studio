import { combineHandedness, mapOrientation, type Handedness } from "./orientation.ts";
import { polylineWidthOffsets } from "./polyline-width.ts";
import { affineAdd, affineDelta, affineKey, affinePoint, affineTransformOffset, roundedPoint, type AffinePoint } from "./block-placement.ts";
import { blockDefinitionById } from "./block-graph.ts";
import { ellipsePointAt, isFullEllipse } from "./ellipse.ts";
import { difference, finite, GeometryDomainError } from "./analytic.ts";
import { angleComponents } from "./angles.ts";
import type { BlockDefinition, BlockInstance, CadDocument, Entity, Point, PrimitiveEntity } from "./cad.ts";
import { dimensionFramePoints, dimensionLayout, dimensionPlacement, retainedDimensionValue } from "./dimensions.ts";
import { arcPointAt, extentPoints, shapeSnapCandidates, type SnapCandidate } from "./geometry.ts";
import { polylineSegments } from "./polyline.ts";
import { transformPrimitive } from "./transform.ts";
import { textFramePoints } from "./typography.ts";

export const blockNameKey = (name: string): string => name.toLowerCase();

export type OccurrencePath = Readonly<{ id: string; top: string; parent?: OccurrencePath }>;
export type ProjectedMember = Readonly<{ entity: PrimitiveEntity; path?: OccurrencePath; visible: boolean }>;
type ProjectedInsertion = Readonly<{ point: Point; path?: OccurrencePath; visible: boolean; representable: boolean }>;
export type ProjectedEntity = Readonly<{
  owner: Entity; members: readonly ProjectedMember[]; insertions: readonly ProjectedInsertion[];
}>;

export function occurrenceIds(path: OccurrencePath | undefined): readonly string[] {
  const ids: string[] = [];
  for (let step = path; step; step = step.parent) ids.push(step.id);
  return Object.freeze(ids.reverse());
}

type MemberValidator = (member: PrimitiveEntity) => PrimitiveEntity;
const validators = new WeakMap<CadDocument, MemberValidator>();
let foreground: { document: CadDocument; groups: readonly ProjectedEntity[]; visible?: readonly ProjectedEntity[] } | undefined;
const relativePrecision = Math.sqrt(Number.EPSILON);
class BlockPlacementError extends Error {}
const precisionError = "Block placement cannot preserve member geometry at these coordinates. Move it nearer the origin or choose a representable scale.";

function vectorPrecision(scale: number, cos: number, sin: number, handedness: Handedness = 1) {
  return (from: Point, to: Point, start: Point, end: Point): void => {
    const old = difference(to, from);
    const size = finite(Math.hypot(old.x, old.y));
    const next = difference(end, start);
    if (size === 0) {
      if (next.x !== 0 || next.y !== 0) throw new BlockPlacementError(precisionError);
      return;
    }
    const dx = old.x / size;
    const dy = handedness * old.y / size;
    const actualLength = finite(size * scale);
    if (!(actualLength > 0) ||
        Math.hypot(next.x / actualLength - (dx * cos - dy * sin),
          next.y / actualLength - (dx * sin + dy * cos)) > relativePrecision) {
      throw new BlockPlacementError(precisionError);
    }
  };
}

type CheckVector = ReturnType<typeof vectorPrecision>;
type Correspondence = Readonly<{ local: Point; precise?: AffinePoint; world: Point }>;
type PointTree = Readonly<{ value: Correspondence; axis: "x" | "y"; below?: PointTree; above?: PointTree }>;

function pointTree(values: Correspondence[], axis: "x" | "y" = "x"): PointTree | undefined {
  if (!values.length) return;
  const other = axis === "x" ? "y" : "x";
  const compareAxis = (a: Correspondence, b: Correspondence, axis: "x" | "y") =>
    a.local[axis] - b.local[axis] || (a.precise?.[axis].low ?? 0) - (b.precise?.[axis].low ?? 0);
  values.sort((a, b) => compareAxis(a, b, axis) || compareAxis(a, b, other));
  const middle = Math.floor(values.length / 2);
  return { value: values[middle], axis, below: pointTree(values.slice(0, middle), other),
    above: pointTree(values.slice(middle + 1), other) };
}

function checkNearbyPlacement(values: Correspondence[], vector: CheckVector): void {
  const tree = pointTree(values.slice());
  const localDelta = (a: Correspondence, b: Correspondence): Point => {
    if (a.precise && b.precise) return affineDelta(a.precise, b.precise);
    return { x: a.local.x - b.local.x, y: a.local.y - b.local.y };
  };
  for (const point of values) {
    let nearest: Correspondence[] = [];
    let distance = Infinity;
    function search(node: PointTree | undefined) {
      if (!node) return;
      const { value, axis, below, above } = node;
      const relative = localDelta(point, value);
      const delta = relative[axis];
      search(delta < 0 ? below : above);
      if (value !== point) {
        const gap = Math.hypot(relative.x, relative.y);
        if (Number.isFinite(gap) && gap <= distance) {
          if (gap < distance) nearest = [];
          distance = gap;
          nearest.push(value);
        }
      }
      if (Math.abs(delta) <= distance) search(delta < 0 ? above : below);
    }
    search(tree);
    for (const neighbor of nearest) vector(origin, localDelta(neighbor, point), point.world, neighbor.world);
  }
}

function memberPrecision(original: PrimitiveEntity, member: PrimitiveEntity, scale: number, vector: CheckVector, handedness: Handedness): void {
  const sourceFraction = (fraction: number) => handedness === 1 ? fraction : 1 - fraction;
  if (original.kind === "line" && member.kind === "line") {
    vector(original.start, original.end, member.start, member.end);
  } else if (original.kind === "polyline" && member.kind === "polyline") {
    const oldSegments = polylineSegments(original);
    const newSegments = polylineSegments(member);
    const offsets = polylineWidthOffsets(member);
    for (const [index, source] of polylineWidthOffsets(original).entries()) {
      const placed = offsets[index];
      vector(source.center, source.left, placed.center, handedness === 1 ? placed.left : placed.right);
      vector(source.center, source.right, placed.center, handedness === 1 ? placed.right : placed.left);
    }
    for (const [index, source] of oldSegments.entries()) {
      const placed = newSegments[index];
      vector(source.start, source.end, placed.start, placed.end);
      if (source.kind === "arc" && placed.kind === "arc") {
        vector(source.start, source.midpoint, placed.start, placed.midpoint);
        if (Math.abs(placed.arc.radius / (source.arc.radius * scale) - 1) > relativePrecision) throw new BlockPlacementError(precisionError);
      }
    }
  } else if (original.kind === "spline" && member.kind === "spline") {
    const count = original.controlPoints.length;
    for (let i = 1; i < count; i++) {
      vector(original.controlPoints[i - 1], original.controlPoints[i], member.controlPoints[i - 1], member.controlPoints[i]);
    }
    if (original.form === "periodic") {
      vector(original.controlPoints[count - 1], original.controlPoints[0], member.controlPoints[count - 1], member.controlPoints[0]);
    }
  } else if (original.kind === "arc" && member.kind === "arc") {
    const a = arcPointAt(original, 0);
    const b = arcPointAt(member, sourceFraction(0));
    vector(a, arcPointAt(original, 1), b, arcPointAt(member, sourceFraction(1)));
    vector(original.center, arcPointAt(original, 0.5), member.center, arcPointAt(member, 0.5));
  } else if (original.kind === "ellipse" && member.kind === "ellipse") {
    const sourceStart = ellipsePointAt(original, 0);
    const placedStart = ellipsePointAt(member, sourceFraction(0));
    if (!isFullEllipse(original)) vector(sourceStart, ellipsePointAt(original, 1), placedStart, ellipsePointAt(member, sourceFraction(1)));
    for (const fraction of [0, 0.25, 0.5, 0.75]) {
      vector(original.center, ellipsePointAt(original, fraction), member.center, ellipsePointAt(member, sourceFraction(fraction)));
    }
  } else if (original.kind === "circle" && member.kind === "circle") {
    // A circle has no orientation; check that its radial extrema retain the radius.
    for (const axis of ["x", "y"] as const) {
      for (const sign of [-1, 1]) {
        const target = member.center[axis] + sign * member.radius;
        const extent = Math.abs(target - member.center[axis]);
        if (Math.abs(extent / member.radius - 1) > relativePrecision) throw new BlockPlacementError(precisionError);
      }
    }
  } else if (original.kind === "dimension" && member.kind === "dimension") {
    const [oldOrigin,...oldPoints] = dimensionFramePoints(original);
    const [newOrigin,...newPoints] = dimensionFramePoints(member);
    vector(oldOrigin,dimensionPlacement(original),newOrigin,dimensionPlacement(member));
    for (const [index,point] of oldPoints.entries()) vector(oldOrigin,point,newOrigin,newPoints[index]);
    for (let index=1;index<oldPoints.length;index++) vector(oldPoints[0],oldPoints[index],newPoints[0],newPoints[index]);
    const sourceMeasure = dimensionLayout(original);
    const factor = sourceMeasure.measurementUnit === "degrees" ? 1 : scale;
    if (!retainedDimensionValue(sourceMeasure.measurement,dimensionLayout(member).measurement,factor,relativePrecision)) {
      throw new BlockPlacementError(precisionError);
    }
  } else if (original.kind === "text" && member.kind === "text") {
    const placed = textFramePoints(member);
    for (const [index, source] of textFramePoints(original).entries()) {
      vector(original.position, source, member.position, placed[index]);
    }
  }
}

const origin = Object.freeze({ x: 0, y: 0 });
const affineOrigin = affinePoint(origin);
type Frame = Readonly<{
  definition: BlockDefinition; offset: AffinePoint; scale: number; rotation: number; handedness: Handedness;
  layerId: string; visible: boolean; path?: OccurrencePath;
}>;

function projectionLayers(document: CadDocument) {
  return { visibleLayers: new Set(document.layers.filter(layer => layer.visible).map(layer => layer.id)),
    zero: document.layers.find(layer => layer.name === "0")?.id };
}

const effectiveLayer = (local: string, enclosing: string, zero: string | undefined) => local === zero ? enclosing : local;

function frameProjector(frame: Frame) {
  const { x: cos, y: sin } = angleComponents(frame.rotation);
  const vector = vectorPrecision(frame.scale, cos, sin, frame.handedness);
  const authored = new Map<string, Correspondence & { placed: AffinePoint }>();
  const occupied = new Set<string>();
  const local = (point: Point): AffinePoint => {
    const key = `${point.x},${point.y}`;
    const previous = authored.get(key);
    if (previous) return previous.placed;
    const placed = affineTransformOffset(point, frame.definition.basePoint, frame.offset, frame.scale, cos, sin, frame.handedness);
    const relative = affineDelta(placed, frame.offset);
    vector(frame.definition.basePoint, point, origin, relative);
    const destination = affineKey(placed);
    if (occupied.has(destination)) throw new BlockPlacementError(precisionError);
    occupied.add(destination);
    // Keep the relative offset for intra-frame checks; the enclosing frame is
    // common and is deliberately not rounded into either point of a pair.
    authored.set(key, { local: point, world: relative, placed });
    return placed;
  };
  return { local, vector, check: () => checkNearbyPlacement([...authored.values()], vector) };
}

function projectBlock(
  document: CadDocument, instance: BlockInstance, validate: MemberValidator, layers: ReturnType<typeof projectionLayers>,
): ProjectedEntity {
  const definition = blockDefinitionById(document, instance.blockId)!;
  const { visibleLayers, zero } = layers;
  const frame: Frame = { definition, offset: affineOrigin, scale: instance.scale, rotation: instance.rotation, handedness: instance.handedness,
    layerId: instance.layerId, visible: visibleLayers.has(instance.layerId) };
  const insertions: ProjectedInsertion[] = [Object.freeze({ point: instance.position, visible: frame.visible, representable: true })];
  const members: ProjectedMember[] = [];
  const shapeIdentity = instance.handedness === 1 && instance.scale === 1 && instance.rotation === 0 &&
    instance.position.x === definition.basePoint.x && instance.position.y === definition.basePoint.y &&
    definition.entities.every(member => member.kind !== "insert");
  const worldCorrespondence = new Map<string, Correspondence>();
  const occupiedWorld = new Set<string>();
  const worldVector = vectorPrecision(1, 1, 0);
  const worldOrigin = affinePoint(instance.position);
  function world(local: AffinePoint): Point {
    const key = affineKey(local);
    const prior = worldCorrespondence.get(key);
    if (prior) return prior.world;
    const placed = roundedPoint(affineAdd(worldOrigin, local));
    const localPoint = roundedPoint(local);
    worldVector(origin, localPoint, instance.position, placed);
    const destination = `${placed.x},${placed.y}`;
    if (occupiedWorld.has(destination)) throw new BlockPlacementError(precisionError);
    occupiedWorld.add(destination);
    worldCorrespondence.set(key, { local: localPoint, precise: local, world: placed });
    return placed;
  }

  const stack = [{ frame, mapping: frameProjector(frame), index: 0 }];
  while (stack.length) {
    const current = stack.at(-1)!;
    const { frame, mapping } = current;
    const member = frame.definition.entities[current.index++];
    if (!member) {
      mapping.check();
      stack.pop();
      continue;
    }
    const layerId = effectiveLayer(member.layerId, frame.layerId, zero);
    const visible = frame.visible && visibleLayers.has(layerId);
    const path: OccurrencePath = Object.freeze({ id: member.id, top: frame.path?.top ?? member.id, parent: frame.path });
    if (member.kind === "insert") {
      const offset = mapping.local(member.position);
      const scale = finite(frame.scale * member.scale);
      if (!(scale > 0)) throw new BlockPlacementError(precisionError);
      const child: Frame = { definition: blockDefinitionById(document, member.blockId)!, offset, scale,
        rotation: mapOrientation(frame.rotation, frame.handedness, member.rotation),
        handedness: combineHandedness(frame.handedness, member.handedness), layerId, visible, path };
      const point = roundedPoint(affineAdd(worldOrigin, offset));
      const achieved = difference(point, instance.position);
      const expected = roundedPoint(offset);
      const span = Math.hypot(expected.x, expected.y);
      const representable = span === 0 || Math.hypot(
        achieved.x / span - expected.x / span, achieved.y / span - expected.y / span,
      ) <= relativePrecision;
      insertions.push(Object.freeze({ point: Object.freeze(point), path, visible, representable }));
      stack.push({ frame: child, mapping: frameProjector(child), index: 0 });
    } else {
      const transformed = shapeIdentity ? member : transformPrimitive(member, point => world(mapping.local(point)), frame.scale, frame.rotation, frame.handedness);
      if (!shapeIdentity) memberPrecision(member, transformed, frame.scale, mapping.vector, frame.handedness);
      members.push(Object.freeze({ entity: validate({ ...transformed, layerId }), path, visible }));
    }
  }
  checkNearbyPlacement([...worldCorrespondence.values()], worldVector);
  return Object.freeze({ owner: instance, members: Object.freeze(members), insertions: Object.freeze(insertions) });
}

function projectDrawing(document: CadDocument, validate: MemberValidator): readonly ProjectedEntity[] {
  const layers = projectionLayers(document);
  return Object.freeze(document.entities.map((owner): ProjectedEntity => {
    if (owner.kind !== "insert") return Object.freeze({ owner, insertions: Object.freeze([]),
      members: Object.freeze([Object.freeze({ entity: owner, visible: layers.visibleLayers.has(owner.layerId) })]) });
    try {
      return projectBlock(document, owner, validate, layers);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error(`Block instance "${owner.id}" of "${blockDefinitionById(document, owner.blockId)?.name ?? owner.blockId}": ${error.message}`, { cause: error });
    }
  }));
}

// Archived source snapshots retain their validation contract, never projected leaves.
export function validateBlockProjection(document: CadDocument, validate: MemberValidator): void {
  const groups = projectDrawing(document, validate);
  validators.set(document, validate);
  foreground = { document, groups };
}

export function projectedEntities(document: CadDocument): readonly ProjectedEntity[] {
  if (foreground?.document === document) return foreground.groups;
  const validate = validators.get(document);
  if (!validate) throw new Error("Validate the drawing before projecting its geometry.");
  const groups = projectDrawing(document, validate);
  foreground = { document, groups };
  return groups;
}

export function visibleProjectedEntities(document: CadDocument): readonly ProjectedEntity[] {
  const projected = projectedEntities(document);
  if (foreground!.visible) return foreground!.visible;
  const groups = Object.freeze(projected.flatMap(group => {
    const members = group.members.filter(member => member.visible);
    if (!members.length) return [];
    return [Object.freeze({ owner: group.owner, members: Object.freeze(members),
      insertions: Object.freeze(group.insertions.filter(item => item.visible)) })];
  }));
  foreground!.visible = groups;
  return groups;
}

export function projectedSnapCandidates(group: ProjectedEntity): readonly SnapCandidate[] {
  const snaps = group.members.flatMap(member => shapeSnapCandidates(member.entity));
  for (const insertion of group.insertions) if (insertion.representable && insertion.visible) snaps.push({ mode: "insertion", point: insertion.point });
  return snaps;
}

export function explodeBlockMembers(document: CadDocument, instance: BlockInstance, placed: ProjectedEntity): readonly Entity[] {
  const definition = blockDefinitionById(document, instance.blockId)!;
  const layers = projectionLayers(document);
  const frame: Frame = { definition, offset: affineOrigin, scale: instance.scale, rotation: instance.rotation, handedness: instance.handedness,
    layerId: instance.layerId, visible: true };
  const mapping = frameProjector(frame);
  const byMember = new Map<string, ProjectedMember[]>();
  for (const leaf of placed.members) {
    const id = leaf.path!.top;
    const entries = byMember.get(id);
    if (entries) entries.push(leaf);
    else byMember.set(id, [leaf]);
  }
  return definition.entities.map(member => {
    if (member.kind !== "insert") return byMember.get(member.id)![0].entity;
    const layerId = effectiveLayer(member.layerId, instance.layerId, layers.zero);
    const position = roundedPoint(affineAdd(affinePoint(instance.position), mapping.local(member.position)));
    const result: BlockInstance = {
      ...member, position, layerId, rotation: mapOrientation(instance.rotation, instance.handedness, member.rotation),
      handedness: combineHandedness(instance.handedness, member.handedness), scale: finite(instance.scale * member.scale),
    };
    const before = byMember.get(member.id)!;
    const recovery = `Cannot explode nested instance "${member.id}" without changing its geometry. Move the block nearer the origin or adjust its placement.`;
    try {
      const after = projectBlock(document, result, member => member, layers).members;
      if (before.length !== after.length || before.some((leaf, index) => !sameProjectedPosition(leaf.entity, after[index].entity))) {
        throw new BlockPlacementError(precisionError);
      }
    } catch (error) {
      if (!(error instanceof BlockPlacementError || error instanceof GeometryDomainError)) throw error;
      throw new Error(recovery, { cause: error });
    }
    return result;
  });
}

function sameProjectedPosition(before: PrimitiveEntity, after: PrimitiveEntity): boolean {
  if (JSON.stringify(before) === JSON.stringify(after)) return true;
  if (before.kind !== after.kind || before.layerId !== after.layerId) return false;
  if (before.kind === "text" && after.kind === "text" && before.handedness !== after.handedness) return false;
  if (before.kind === "dimension" && after.kind === "dimension" &&
      dimensionLayout(before).label.text !== dimensionLayout(after).label.text) return false;
  const original = extentPoints(before);
  const moved = extentPoints(after);
  if (original.length !== moved.length) return false;
  const anchor = original[0];
  let size = 0;
  for (const point of original) size = Math.max(size, Math.hypot(point.x - anchor.x, point.y - anchor.y));
  return original.every((point, i) => Math.hypot(point.x - moved[i].x, point.y - moved[i].y) <= size * relativePrecision);
}
