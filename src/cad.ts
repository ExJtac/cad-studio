export type Point = Readonly<{ x: number; y: number }>;
export const unitMillimetres = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 } as const;
export type Unit = keyof typeof unitMillimetres;
export type Layer = Readonly<{ id: string; name: string; color: string; visible: boolean; locked: boolean }>;
export type Shape =
  | Readonly<{ kind: "line"; start: Point; end: Point }>
  | Readonly<{ kind: "polyline"; points: readonly Point[]; closed: boolean }>
  | Readonly<{ kind: "circle"; center: Point; radius: number }>
  | Readonly<{ kind: "rectangle"; start: Point; end: Point }>;
export type Entity = Shape & Readonly<{ id: string; layerId: string }>;
export type CadDocument = Readonly<{
  format: "cad-studio";
  version: 1;
  name: string;
  units: Unit;
  activeLayerId: string;
  layers: readonly Layer[];
  entities: readonly Entity[];
}>;

export type CadCommand =
  | { type: "add"; entity: Entity }
  | { type: "delete"; ids: readonly string[] }
  | { type: "move"; ids: readonly string[]; delta: Point }
  | { type: "put-layer"; layer: Layer }
  | { type: "activate-layer"; id: string }
  | { type: "set-units"; units: Unit }
  | { type: "rename"; name: string };

export function createDocument(name = "Untitled drawing", units: Unit = "mm"): CadDocument {
  return validateDocument({
    format: "cad-studio", version: 1, name, units, activeLayerId: "0",
    layers: [{ id: "0", name: "0", color: "#b5d9e8", visible: true, locked: false }],
    entities: [],
  });
}

function record(value: unknown, context: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${context}.`);
  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, allowed: readonly string[], context: string) {
  const extra = Object.keys(value).find(key => !allowed.includes(key));
  if (extra) throw new Error(`Unsupported field "${extra}" in ${context}.`);
}

function nonempty(value: unknown, context: string): string {
  if (typeof value !== "string" || !value.trim() || /[\u0000-\u001F\u007F]/.test(value)) throw new Error(`Invalid ${context}.`);
  return value;
}

function number(value: unknown, context: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Invalid ${context}. Expected a finite number.`);
  return value;
}

function boolean(value: unknown, context: string): boolean {
  if (typeof value !== "boolean") throw new Error(`Invalid ${context}.`);
  return value;
}

function point(value: unknown): Point {
  const data = record(value, "point");
  fields(data, ["x", "y"], "point");
  return Object.freeze({ x: number(data.x, "X coordinate"), y: number(data.y, "Y coordinate") });
}

function layer(value: unknown): Layer {
  const data = record(value, "layer");
  fields(data, ["id", "name", "color", "visible", "locked"], "layer");
  const color = nonempty(data.color, "layer color");
  if (!/^#[\da-f]{6}$/i.test(color)) throw new Error("Layer color must be #RRGGBB.");
  return Object.freeze({
    id: nonempty(data.id, "layer ID"), name: nonempty(data.name, "layer name"), color,
    visible: boolean(data.visible, "layer visibility"), locked: boolean(data.locked, "layer lock"),
  });
}

function same(a: Point, b: Point) {
  return a.x === b.x && a.y === b.y;
}

function entity(value: unknown): Entity {
  const data = record(value, "entity");
  const identity = { id: nonempty(data.id, "entity ID"), layerId: nonempty(data.layerId, "entity layer ID") };
  const common = ["id", "layerId", "kind"];
  switch (data.kind) {
    case "line":
    case "rectangle": {
      fields(data, [...common, "start", "end"], data.kind);
      const start = point(data.start);
      const end = point(data.end);
      const degenerate = data.kind === "line" ? same(start, end) : start.x === end.x || start.y === end.y;
      if (degenerate) throw new Error(`Degenerate ${data.kind}.`);
      if (!Number.isFinite(end.x - start.x) || !Number.isFinite(end.y - start.y)) throw new Error("Entity extent exceeds the numeric range.");
      return Object.freeze({ ...identity, kind: data.kind, start, end });
    }
    case "circle": {
      fields(data, [...common, "center", "radius"], "circle");
      const radius = number(data.radius, "circle radius");
      const center = point(data.center);
      if (radius <= 0) throw new Error("Circle radius must be positive.");
      if (![2 * radius, center.x + radius, center.x - radius, center.y + radius, center.y - radius].every(Number.isFinite)) {
        throw new Error("Circle extent exceeds the numeric range.");
      }
      if (center.x + radius === center.x || center.x - radius === center.x ||
          center.y + radius === center.y || center.y - radius === center.y) {
        throw new Error("Circle radius is below the precision of its center coordinates.");
      }
      return Object.freeze({ ...identity, kind: "circle", center, radius });
    }
    case "polyline": {
      fields(data, [...common, "points", "closed"], "polyline");
      const closed = boolean(data.closed, "polyline closure");
      if (!Array.isArray(data.points) || data.points.length < (closed ? 3 : 2)) {
        throw new Error(closed ? "A closed polyline needs at least three vertices." : "A polyline needs at least two vertices.");
      }
      const points = data.points.map(point);
      if (points.some((p, i) => i > 0 && same(p, points[i - 1])) || (closed && same(points[0], points.at(-1)!))) {
        throw new Error("Polyline has consecutive duplicate vertices.");
      }
      return Object.freeze({ ...identity, kind: "polyline", points: Object.freeze(points), closed });
    }
    default:
      throw new Error(`Unsupported entity kind "${String(data.kind)}".`);
  }
}

export function validateDocument(value: unknown): CadDocument {
  const data = record(value, "document");
  if (data.format !== "cad-studio" || data.version !== 1) throw new Error("Unsupported CAD Studio document format or version.");
  fields(data, ["format", "version", "name", "units", "activeLayerId", "layers", "entities"], "document");
  const name = nonempty(data.name, "drawing name");
  if (typeof data.units !== "string" || !Object.hasOwn(unitMillimetres, data.units)) throw new Error("Unsupported drawing units.");
  const units = data.units as Unit;
  if (!Array.isArray(data.layers) || !data.layers.length) throw new Error("A drawing needs at least one layer.");
  if (!Array.isArray(data.entities)) throw new Error("Invalid entity list.");
  const layers = data.layers.map(layer);
  const layerIds = new Set(layers.map(item => item.id));
  if (layerIds.size !== layers.length) throw new Error("Duplicate layer ID.");
  if (new Set(layers.map(item => item.name.toLowerCase())).size !== layers.length) throw new Error("Duplicate layer name.");
  const activeLayerId = nonempty(data.activeLayerId, "active layer ID");
  if (!layerIds.has(activeLayerId)) throw new Error("Active layer does not exist.");
  const entities = data.entities.map(entity);
  if (new Set(entities.map(item => item.id)).size !== entities.length) throw new Error("Duplicate entity ID.");
  if (entities.some(item => !layerIds.has(item.layerId))) throw new Error("Entity refers to a missing layer.");
  return Object.freeze({
    format: "cad-studio", version: 1, name, units, activeLayerId,
    layers: Object.freeze(layers), entities: Object.freeze(entities),
  });
}

export function parseDocument(source: string): CadDocument {
  let data: unknown;
  try { data = JSON.parse(source); }
  catch { throw new Error("The drawing is not valid JSON."); }
  return validateDocument(data);
}

export function serializeDocument(document: CadDocument): string {
  return `${JSON.stringify(validateDocument(document), null, 2)}\n`;
}

function translate(item: Entity, delta: Point): Entity {
  const offset = (position: Point): Point => ({ x: position.x + delta.x, y: position.y + delta.y });
  switch (item.kind) {
    case "line":
    case "rectangle": return { ...item, start: offset(item.start), end: offset(item.end) };
    case "circle": return { ...item, center: offset(item.center) };
    case "polyline": return { ...item, points: item.points.map(offset) };
  }
}

function apply(document: CadDocument, command: CadCommand): CadDocument {
  const requireEditable = (id: string) => {
    const target = document.layers.find(item => item.id === id);
    if (!target) throw new Error("Layer does not exist.");
    if (target.locked || !target.visible) throw new Error(`Layer "${target.name}" must be visible and unlocked.`);
  };
  switch (command.type) {
    case "add":
      requireEditable(command.entity.layerId);
      return { ...document, entities: [...document.entities, command.entity] };
    case "move":
    case "delete": {
      const ids = new Set(command.ids);
      if (!ids.size) return document;
      for (const id of ids) {
        const target = document.entities.find(item => item.id === id);
        if (!target) throw new Error(`Entity "${id}" does not exist.`);
        requireEditable(target.layerId);
      }
      if (command.type === "delete") return { ...document, entities: document.entities.filter(item => !ids.has(item.id)) };
      const delta = point(command.delta);
      if (delta.x === 0 && delta.y === 0) return document;
      return { ...document, entities: document.entities.map(item => ids.has(item.id) ? translate(item, delta) : item) };
    }
    case "activate-layer":
      return command.id === document.activeLayerId ? document : { ...document, activeLayerId: command.id };
    case "put-layer": {
      const old = document.layers.find(item => item.id === command.layer.id);
      if (old && old.name === command.layer.name && old.color === command.layer.color &&
          old.visible === command.layer.visible && old.locked === command.layer.locked) return document;
      const layers = old ? document.layers.map(item => item.id === command.layer.id ? command.layer : item) : [...document.layers, command.layer];
      return { ...document, layers };
    }
    case "set-units":
      return command.units === document.units ? document : { ...document, units: command.units };
    case "rename":
      return command.name === document.name ? document : { ...document, name: command.name };
  }
}

export class History {
  #document: CadDocument;
  #past: CadDocument[] = [];
  #future: CadDocument[] = [];

  constructor(document = createDocument()) { this.#document = validateDocument(document); }
  get document() { return this.#document; }
  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }

  execute(command: CadCommand | readonly CadCommand[]): boolean {
    const commands: readonly CadCommand[] = Array.isArray(command) ? command : [command as CadCommand];
    let next = this.#document;
    for (const step of commands) {
      const candidate = apply(next, step);
      if (candidate !== next) next = validateDocument(candidate);
    }
    if (next === this.#document) return false;
    this.#past.push(this.#document);
    if (this.#past.length > 100) this.#past.shift();
    this.#document = next;
    this.#future = [];
    return true;
  }

  undo(): boolean {
    const previous = this.#past.pop();
    if (!previous) return false;
    this.#future.push(this.#document);
    this.#document = previous;
    return true;
  }

  redo(): boolean {
    const next = this.#future.pop();
    if (!next) return false;
    this.#past.push(this.#document);
    this.#document = next;
    return true;
  }

  replace(document: CadDocument) {
    const validated = validateDocument(document);
    this.#document = validated;
    this.#past = [];
    this.#future = [];
  }
}

export function rectangleVertices(start: Point, end: Point): readonly Point[] {
  return [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }];
}

export function snapPoints(item: Entity): readonly Point[] {
  switch (item.kind) {
    case "line": return [item.start, item.end];
    case "rectangle": return rectangleVertices(item.start, item.end);
    case "polyline": return item.points;
    case "circle": return [
      item.center, { x: item.center.x + item.radius, y: item.center.y },
      { x: item.center.x - item.radius, y: item.center.y },
      { x: item.center.x, y: item.center.y + item.radius },
      { x: item.center.x, y: item.center.y - item.radius },
    ];
  }
}

export function visibleEntities(document: CadDocument): readonly Entity[] {
  const visible = new Set(document.layers.filter(item => item.visible).map(item => item.id));
  return document.entities.filter(item => visible.has(item.layerId));
}

export function bounds(entities: readonly Entity[]) {
  if (!entities.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of entities) {
    for (const position of snapPoints(item)) {
      minX = Math.min(minX, position.x);
      minY = Math.min(minY, position.y);
      maxX = Math.max(maxX, position.x);
      maxY = Math.max(maxY, position.y);
    }
  }
  return { minX, minY, maxX, maxY };
}
