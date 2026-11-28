import { ellipsePointAt, isFullEllipse } from "./ellipse.ts";
import { alongAxis, difference, finite } from "./analytic.ts";
import { angleComponents } from "./angles.ts";
import type { BlockDefinition, BlockInstance, CadDocument, Entity, Point, PrimitiveEntity } from "./cad.ts";
import { dimensionLayout } from "./dimensions.ts";
import { arcPointAt, shapeSnapCandidates, type SnapCandidate } from "./geometry.ts";
import { polylineSegments } from "./polyline.ts";
import { transformPrimitive } from "./transform.ts";
import { layoutText } from "./typography.ts";

export const blockNameKey = (name: string): string => name.toLowerCase();

export type ProjectedEntity = Readonly<{ owner: Entity; members: readonly PrimitiveEntity[] }>;
const cache = new WeakMap<CadDocument, readonly ProjectedEntity[]>();
const visibleCache = new WeakMap<CadDocument, readonly ProjectedEntity[]>();
const relativePrecision = Math.sqrt(Number.EPSILON);
const precisionError = "Block placement cannot preserve member geometry at these coordinates. Move it nearer the origin or choose a representable scale.";

function vectorPrecision(scale: number, cos: number, sin: number) {
  return (from: Point, to: Point, start: Point, end: Point): void => {
    const old = difference(to, from);
    const size = finite(Math.hypot(old.x, old.y));
    const next = difference(end, start);
    if (size === 0) {
      if (next.x !== 0 || next.y !== 0) throw new Error(precisionError);
      return;
    }
    const dx = old.x / size;
    const dy = old.y / size;
    const actualLength = finite(size * scale);
    if (!(actualLength > 0) ||
        Math.hypot(next.x / actualLength - (dx * cos - dy * sin),
          next.y / actualLength - (dx * sin + dy * cos)) > relativePrecision) {
      throw new Error(precisionError);
    }
  };
}

type CheckVector = ReturnType<typeof vectorPrecision>;
type Correspondence = Readonly<{ local: Point; world: Point }>;
type PointTree = Readonly<{ value: Correspondence; axis: "x" | "y"; below?: PointTree; above?: PointTree }>;

function pointTree(values: Correspondence[], axis: "x" | "y" = "x"): PointTree | undefined {
  if (!values.length) return;
  const other = axis === "x" ? "y" : "x";
  values.sort((a, b) => a.local[axis] - b.local[axis] || a.local[other] - b.local[other]);
  const middle = Math.floor(values.length / 2);
  return { value: values[middle], axis, below: pointTree(values.slice(0, middle), other),
    above: pointTree(values.slice(middle + 1), other) };
}

function checkNearbyPlacement(values: Correspondence[], vector: CheckVector): void {
  const tree = pointTree(values.slice());
  for (const point of values) {
    let nearest: Correspondence[] = [];
    let distance = Infinity;
    function search(node: PointTree | undefined) {
      if (!node) return;
      const { value, axis, below, above } = node;
      const delta = point.local[axis] - value.local[axis];
      search(delta < 0 ? below : above);
      if (value !== point) {
        const gap = Math.hypot(point.local.x - value.local.x, point.local.y - value.local.y);
        if (Number.isFinite(gap) && gap <= distance) {
          if (gap < distance) nearest = [];
          distance = gap;
          nearest.push(value);
        }
      }
      if (Math.abs(delta) <= distance) search(delta < 0 ? above : below);
    }
    search(tree);
    for (const neighbor of nearest) vector(point.local, neighbor.local, point.world, neighbor.world);
  }
}

function memberPrecision(original: PrimitiveEntity, member: PrimitiveEntity, scale: number, vector: CheckVector): void {
  if (original.kind === "line" && member.kind === "line") {
    vector(original.start, original.end, member.start, member.end);
  } else if (original.kind === "polyline" && member.kind === "polyline") {
    const oldSegments = polylineSegments(original);
    const newSegments = polylineSegments(member);
    for (const [index, source] of oldSegments.entries()) {
      const placed = newSegments[index];
      vector(source.start, source.end, placed.start, placed.end);
      if (source.kind === "arc" && placed.kind === "arc") {
        vector(source.start, source.midpoint, placed.start, placed.midpoint);
        if (Math.abs(placed.arc.radius / (source.arc.radius * scale) - 1) > relativePrecision) throw new Error(precisionError);
      }
    }
  } else if (original.kind === "arc" && member.kind === "arc") {
    const a = arcPointAt(original, 0);
    const b = arcPointAt(member, 0);
    vector(a, arcPointAt(original, 1), b, arcPointAt(member, 1));
    vector(original.center, arcPointAt(original, 0.5), member.center, arcPointAt(member, 0.5));
  } else if (original.kind === "ellipse" && member.kind === "ellipse") {
    const sourceStart = ellipsePointAt(original, 0);
    const placedStart = ellipsePointAt(member, 0);
    if (!isFullEllipse(original)) vector(sourceStart, ellipsePointAt(original, 1), placedStart, ellipsePointAt(member, 1));
    for (const fraction of [0, 0.25, 0.5, 0.75]) {
      vector(original.center, ellipsePointAt(original, fraction), member.center, ellipsePointAt(member, fraction));
    }
  } else if (original.kind === "circle" && member.kind === "circle") {
    // A circle has no orientation; check that its radial extrema retain the radius.
    for (const axis of ["x", "y"] as const) {
      for (const sign of [-1, 1]) {
        const target = member.center[axis] + sign * member.radius;
        const extent = Math.abs(target - member.center[axis]);
        if (Math.abs(extent / member.radius - 1) > relativePrecision) throw new Error(precisionError);
      }
    }
  } else if (original.kind === "dimension" && member.kind === "dimension") {
    vector(original.start, original.end, member.start, member.end);
    vector(original.start, original.placement, member.start, member.placement);
    if (Math.abs(dimensionLayout(member).measurement / (dimensionLayout(original).measurement * scale) - 1) > relativePrecision) {
      throw new Error(precisionError);
    }
  } else if (original.kind === "text" && member.kind === "text") {
    const end = alongAxis(original.position, angleComponents(original.rotation), layoutText(original).advance);
    const placedEnd = alongAxis(member.position, angleComponents(member.rotation), layoutText(member).advance);
    vector(original.position, end, member.position, placedEnd);
  }
}

export function expandInsert(instance: BlockInstance, definition: BlockDefinition, layerZeroId: string | undefined): readonly PrimitiveEntity[] {
  const { position, scale, rotation } = instance;
  const { basePoint } = definition;
  const { x: cos, y: sin } = angleComponents(rotation);
  const identity = scale === 1 && rotation === 0 && basePoint.x === position.x && basePoint.y === position.y;
  const occupied = new Set<string>();
  const correspondence = new Map<string, Correspondence>();
  const vector = vectorPrecision(scale, cos, sin);
  const project = (value: Point): Point => {
    const sourceKey = `${value.x},${value.y}`;
    const existing = correspondence.get(sourceKey);
    if (existing) return existing.world;
    const delta = difference(value, basePoint);
    const x = finite(delta.x * scale);
    const y = finite(delta.y * scale);
    const placed = { x: finite(position.x + (x * cos - y * sin)), y: finite(position.y + (x * sin + y * cos)) };
    vector(basePoint, value, position, placed);
    const key = `${placed.x},${placed.y}`;
    if (occupied.has(key)) throw new Error(precisionError);
    occupied.add(key);
    correspondence.set(sourceKey, { local: value, world: placed });
    return placed;
  };
  const members = definition.entities.map(member => {
    const transformed = identity ? member : transformPrimitive(member, project, scale, rotation);
    if (!identity) memberPrecision(member, transformed, scale, vector);
    return Object.freeze({ ...transformed, layerId: member.layerId === layerZeroId ? instance.layerId : member.layerId });
  });
  // Compare nearby authored points directly so a distant definition base cannot mask distorted local spacing.
  checkNearbyPlacement([...correspondence.values()], vector);
  return Object.freeze(members);
}

function projectDrawing(document: CadDocument, freezeMember: (member: PrimitiveEntity) => PrimitiveEntity): readonly ProjectedEntity[] {
  const definitions = new Map(document.blocks.map(block => [block.id, block]));
  const zero = document.layers.find(layer => layer.name === "0")?.id;
  return Object.freeze(document.entities.map((owner): ProjectedEntity => {
    if (owner.kind !== "insert") return Object.freeze({ owner, members: Object.freeze([owner]) });
    const definition = definitions.get(owner.blockId);
    if (!definition) throw new Error(`Block instance "${owner.id}" refers to a missing definition.`);
    try {
      return Object.freeze({ owner, members: Object.freeze(expandInsert(owner, definition, zero).map(freezeMember)) });
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error(`Block instance "${owner.id}" of "${definition.name}": ${error.message}`, { cause: error });
    }
  }));
}

// A validated snapshot installs its projections before it is published.
export function validateBlockProjection(document: CadDocument, validateMember: (member: PrimitiveEntity) => PrimitiveEntity): void {
  cache.set(document, projectDrawing(document, validateMember));
}

export function projectedEntities(document: CadDocument): readonly ProjectedEntity[] {
  const known = cache.get(document);
  if (known) return known;
  const groups = projectDrawing(document, member => member);
  if (Object.isFrozen(document)) cache.set(document, groups);
  return groups;
}

export function visibleProjectedEntities(document: CadDocument): readonly ProjectedEntity[] {
  const known = visibleCache.get(document);
  if (known) return known;
  const visible = new Set(document.layers.filter(layer => layer.visible).map(layer => layer.id));
  const groups = Object.freeze(projectedEntities(document).flatMap(group => {
    if (!visible.has(group.owner.layerId)) return [];
    const members = group.members.filter(member => visible.has(member.layerId));
    if (members.length === group.members.length) return [group];
    return members.length ? [Object.freeze({ owner: group.owner, members: Object.freeze(members) })] : [];
  }));
  if (Object.isFrozen(document)) visibleCache.set(document, groups);
  return groups;
}

export function projectedSnapCandidates(group: ProjectedEntity): readonly SnapCandidate[] {
  const snaps = group.members.flatMap(shapeSnapCandidates);
  if (group.owner.kind === "insert") snaps.push({ mode: "insertion", point: group.owner.position });
  return snaps;
}
