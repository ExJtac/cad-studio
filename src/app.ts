import "./style.css";
import {
  History, bounds, createDocument, parseDocument, rectangleVertices, serializeDocument,
  snapPoints, visibleEntities, type CadCommand, type CadDocument, type Entity, type Layer, type Point, type Shape, type Unit,
} from "./cad.ts";
import { dxfImportCoverage, readDxf, writeDxf } from "./dxf.ts";

const html = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};
const canvas = document.querySelector<SVGSVGElement>("#drawing")!;
const layerPanel = html("layers");
const properties = html("properties");
const commandInput = html<HTMLInputElement>("command-input");
const coordinateInput = html<HTMLInputElement>("coordinate-input");
const coordinateForm = html<HTMLFormElement>("coordinate-form");
const fileInput = html<HTMLInputElement>("file-input");
const gridInput = html<HTMLInputElement>("grid-spacing");
const nameInput = html<HTMLInputElement>("drawing-name");
const unitsInput = html<HTMLSelectElement>("units");
const exportDialog = html<HTMLDialogElement>("export-dialog");
const toolDefinitions = {
  select: ["Select", "V", "M5 3l13 10-6 1-2 6z"],
  line: ["Line", "L", "M5 18L18 5M4 18h2m11-13h2"],
  polyline: ["Polyline", "P", "M3 16l5-9 7 10 6-10"],
  circle: ["Circle", "C", "M20 12a8 8 0 1 0-16 0 8 8 0 0 0 16 0ZM12 12h.1"],
  rectangle: ["Rectangle", "R", "M4 6h16v12H4z"],
  move: ["Move", "M", "M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"],
  pan: ["Pan", "H", "M7 12V7a1.5 1.5 0 0 1 3 0v3-6a1.5 1.5 0 0 1 3 0v6-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 4-3 7-7 7h-1l-6-6a1.5 1.5 0 0 1 2-2l2 1"],
} as const;
type Tool = keyof typeof toolDefinitions;

const history = new History();
let savedDocument = history.document;
let generation = 0;
let saving = false;
let tool: Tool = "select";
let selected = new Set<string>();
let points: Point[] = [];
let cursor: Point | undefined;
let snapMarker: Point | undefined;
let width = 0;
let height = 0;
let scale = 4;
let center: Point = { x: 15, y: 12 };
let panStart: { pointer: number; x: number; y: number; center: Point } | undefined;
let spaceHeld = false;
let gridSpacing = 10;
let nextId = 1;
const toolButtons = new Map<Tool, HTMLButtonElement>();

function id(kind: "entity" | "layer") {
  const occupied = kind === "entity" ? history.document.entities : history.document.layers;
  let value: string;
  do { value = `${kind}-${nextId++}`; } while (occupied.some(item => item.id === value));
  return value;
}

const formatPoint = (p: Point) => `${p.x}, ${p.y}`;
const message = (text: string, error = false) => {
  const status = html("status");
  status.textContent = text;
  status.dataset.error = String(error);
};
function run(action: () => void) {
  try { action(); }
  catch (error) { message(error instanceof Error ? error.message : String(error), true); }
}

function instructions() {
  const count = points.length;
  return {
    select: "Select geometry. Shift-click to add to the selection. Scroll to zoom. Middle-drag to pan.",
    line: count ? "Line · Specify endpoint." : "Line · Specify start point.",
    rectangle: count ? "Rectangle · Specify opposite corner." : "Rectangle · Specify first corner.",
    circle: count ? "Circle · Specify radius or a point on the circle." : "Circle · Specify center.",
    polyline: count ? `Polyline · ${count} vertices. Add a vertex, or enter “finish” or “close”.` : "Polyline · Specify first vertex.",
    move: !selected.size ? "Move · Select geometry first." : count ? "Move · Specify destination." : "Move · Specify base point or enter a displacement.",
    pan: "Pan · Drag to move the view.",
  }[tool];
}

function setTool(next: Tool, announce = true) {
  tool = next;
  points = [];
  cursor = undefined;
  snapMarker = undefined;
  canvas.dataset.tool = tool;
  coordinateForm.hidden = tool === "select" || tool === "pan";
  coordinateInput.value = "";
  coordinateInput.placeholder = tool === "circle" && points.length ? "radius or x,y" : "x,y";
  for (const [key, button] of toolButtons) button.setAttribute("aria-pressed", String(key === tool));
  if (announce) message(instructions());
  renderViewport();
}

function appendShape(shape: Shape) {
  execute({ type: "add", entity: { ...shape, id: id("entity"), layerId: history.document.activeLayerId } });
}

function execute(command: CadCommand | readonly CadCommand[]) {
  if (history.execute(command)) render();
}

function undoOrRedo(which: "undo" | "redo") {
  if (history[which]()) {
    points = [];
    cursor = undefined;
    snapMarker = undefined;
    render();
    message(which === "undo" ? "Change undone." : "Change redone.");
  }
}

const toScreen = (p: Point): Point => ({ x: width / 2 + (p.x - center.x) * scale, y: height / 2 - (p.y - center.y) * scale });
const toModel = (x: number, y: number): Point => ({ x: center.x + (x - width / 2) / scale, y: center.y - (y - height / 2) / scale });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function geometry(item: Shape): SVGElement | undefined {
  if (item.kind === "circle") {
    const p = toScreen(item.center);
    const r = item.radius * scale;
    if (![p.x, p.y, r].every(Number.isFinite)) return;
    return svg("circle", { cx: p.x, cy: p.y, r });
  }
  const modelPoints = item.kind === "line" ? [item.start, item.end] :
    item.kind === "rectangle" ? rectangleVertices(item.start, item.end) : item.points;
  const positions = modelPoints.map(toScreen);
  if (!positions.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return;
  const closed = item.kind === "rectangle" || (item.kind === "polyline" && item.closed);
  return svg(closed ? "polygon" : "polyline", { points: positions.map(p => `${p.x},${p.y}`).join(" ") });
}

function renderViewport() {
  const layers = new Map(history.document.layers.map(item => [item.id, item]));
  const visible = visibleEntities(history.document);
  const fragment = document.createDocumentFragment();
  for (const item of visible) {
    const shape = geometry(item);
    if (!shape) continue;
    const layer = layers.get(item.layerId)!;
    const hit = shape.cloneNode() as SVGElement;
    const group = svg("g", { "data-testid": `entity-${item.id}`, "data-entity-id": item.id, "data-kind": item.kind });
    shape.setAttribute("class", selected.has(item.id) ? "geometry selected" : "geometry");
    shape.setAttribute("stroke", layer.color);
    hit.setAttribute("class", "hit-target");
    group.append(shape, hit);
    fragment.append(group);
  }
  document.querySelector("#entities")!.replaceChildren(fragment);

  const origin = toScreen({ x: 0, y: 0 });
  const grid = document.querySelector("#grid")!;
  const gridPixels = gridSpacing * scale;
  const spacing = gridPixels > 0 && gridPixels < 12
    ? Math.max(12, gridPixels * 10 ** Math.ceil(Math.log10(12) - Math.log10(gridPixels)))
    : gridPixels;
  const showGrid = Number.isFinite(origin.x) && Number.isFinite(origin.y) && Number.isFinite(spacing) && spacing >= 12 && spacing < 1500;
  html("background-grid").toggleAttribute("hidden", !showGrid);
  if (showGrid) {
    grid.setAttribute("width", String(spacing));
    grid.setAttribute("height", String(spacing));
    grid.setAttribute("x", String(origin.x % spacing));
    grid.setAttribute("y", String(origin.y % spacing));
    document.querySelector("#grid-path")!.setAttribute("d", `M${spacing} 0H0V${spacing}`);
  }
  const axes = document.querySelector("#axes")!;
  axes.replaceChildren();
  if (origin.x >= 0 && origin.x <= width) axes.append(svg("line", { x1: origin.x, y1: 0, x2: origin.x, y2: height }));
  if (origin.y >= 0 && origin.y <= height) axes.append(svg("line", { x1: 0, y1: origin.y, x2: width, y2: origin.y }));
  const zoom = scale / 4 * 100;
  html("zoom-readout").textContent = `${zoom >= 1 && zoom < 1e6 ? Math.round(zoom) : zoom.toExponential(1)}%`;
  html("empty").hidden = history.document.entities.length !== 0 || tool !== "select";
  renderPreview();
}

function renderPreview() {
  const preview = document.querySelector("#preview")!;
  const first = points[0];
  let draft: Shape | undefined;
  if (first && cursor) {
    if (tool === "line" || tool === "rectangle" || tool === "move") draft = { kind: tool === "rectangle" ? "rectangle" : "line", start: first, end: cursor };
    if (tool === "circle") draft = { kind: "circle", center: first, radius: distance(first, cursor) };
    if (tool === "polyline") draft = { kind: "polyline", points: [...points, cursor], closed: false };
  }
  preview.replaceChildren();
  if (draft) {
    const node = geometry(draft);
    if (node) {
      node.setAttribute("class", "preview-geometry");
      preview.append(node);
    }
  }
  if (snapMarker) {
    const p = toScreen(snapMarker);
    preview.append(svg("rect", { x: p.x - 4, y: p.y - 4, width: 8, height: 8, class: "snap-indicator" }));
  }
}

function createLayerButton(text: string, label: string, action: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", () => run(action));
  return button;
}

function renderLayers() {
  layerPanel.replaceChildren();
  for (const layer of history.document.layers) {
    const row = document.createElement("div");
    row.className = `layer-row${history.document.activeLayerId === layer.id ? " active" : ""}`;
    row.dataset.testid = `layer-${layer.id}`;
    const title = createLayerButton("", `Activate layer ${layer.name}`, () => {
      execute({ type: "activate-layer", id: layer.id });
      message(`Active layer · ${layer.name}`);
    });
    title.className = "layer-name";
    title.setAttribute("aria-pressed", String(layer.id === history.document.activeLayerId));
    const swatch = document.createElement("span");
    swatch.className = "layer-color";
    swatch.style.backgroundColor = layer.color;
    const name = document.createElement("span");
    name.textContent = layer.name;
    title.append(swatch, name);
    const visibility = createLayerButton(layer.visible ? "◉" : "○", `${layer.visible ? "Hide" : "Show"} layer ${layer.name}`, () => {
      execute({ type: "put-layer", layer: { ...layer, visible: !layer.visible } });
    });
    const lock = createLayerButton(layer.locked ? "▣" : "□", `${layer.locked ? "Unlock" : "Lock"} layer ${layer.name}`, () => {
      execute({ type: "put-layer", layer: { ...layer, locked: !layer.locked } });
    });
    lock.setAttribute("aria-pressed", String(layer.locked));
    row.append(title, visibility, lock);
    layerPanel.append(row);
  }
}

function renderProperties() {
  const items = history.document.entities.filter(item => selected.has(item.id));
  if (items.length !== 1) {
    properties.textContent = items.length ? `${items.length} entities selected` : "No selection";
    return;
  }
  const item = items[0];
  const layer = history.document.layers.find(entry => entry.id === item.layerId)!;
  const pairs = new Map<string, string>([["Type", item.kind], ["Layer", layer.name]]);
  if (item.kind === "circle") {
    pairs.set("Center", formatPoint(item.center));
    pairs.set("Radius", String(item.radius));
  } else if (item.kind === "polyline") {
    pairs.set("Vertices", String(item.points.length));
    pairs.set("Closed", item.closed ? "Yes" : "No");
  } else {
    pairs.set(item.kind === "line" ? "Start" : "Corner", formatPoint(item.start));
    pairs.set(item.kind === "line" ? "End" : "Opposite", formatPoint(item.end));
  }
  const list = document.createElement("dl");
  for (const [label, value] of pairs) {
    const term = document.createElement("dt");
    const desc = document.createElement("dd");
    term.textContent = label;
    desc.textContent = value;
    list.append(term, desc);
  }
  properties.replaceChildren(list);
}

function updateSelection() {
  const visible = new Set(visibleEntities(history.document).map(item => item.id));
  selected = new Set([...selected].filter(item => visible.has(item)));
  html<HTMLButtonElement>("delete").disabled = selected.size === 0;
  renderProperties();
  renderViewport();
}

function render() {
  const current = history.document;
  nameInput.value = current.name;
  unitsInput.value = current.units;
  html("footer-unit").textContent = current.units;
  html("entity-count").textContent = `${current.entities.length} ${current.entities.length === 1 ? "entity" : "entities"}`;
  html("dirty-indicator").classList.toggle("dirty", current !== savedDocument);
  html<HTMLButtonElement>("undo").disabled = !history.canUndo;
  html<HTMLButtonElement>("redo").disabled = !history.canRedo;
  renderLayers();
  updateSelection();
  document.title = `${current.name} · CAD Studio`;
}

function fit() {
  const view = fittedView(history.document);
  center = view.center;
  scale = view.scale;
  renderViewport();
}

function fittedView(drawing: CadDocument) {
  const box = bounds(visibleEntities(drawing));
  if (!box) return { scale: 4, center: { x: 15, y: 12 } };
  const dx = box.maxX - box.minX;
  const dy = box.maxY - box.minY;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error("Drawing extent exceeds the numeric range for Fit.");
  return {
    scale: Math.min(1e8, Math.max(1, width - 110) / dx, Math.max(1, height - 110) / dy),
    center: { x: box.minX + dx / 2, y: box.minY + dy / 2 },
  };
}

function zoom(factor: number, x = width / 2, y = height / 2) {
  const anchor = toModel(x, y);
  const next = Math.max(Math.min(scale, 1e-304), Math.min(1e8, scale * factor));
  const target = { x: anchor.x - (x - width / 2) / next, y: anchor.y + (y - height / 2) / next };
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return;
  scale = next;
  center = target;
  renderViewport();
}

function snapped(raw: Point): Point {
  snapMarker = undefined;
  if (html<HTMLInputElement>("object-snap").checked) {
    let tolerance = 9 / scale;
    for (const item of visibleEntities(history.document)) {
      for (const p of snapPoints(item)) {
        const gap = distance(p, raw);
        if (gap <= tolerance) {
          snapMarker = p;
          tolerance = gap;
        }
      }
    }
    if (snapMarker) return snapMarker;
  }
  if (html<HTMLInputElement>("grid-snap").checked) {
    const snapped = { x: Math.round(raw.x / gridSpacing) * gridSpacing, y: Math.round(raw.y / gridSpacing) * gridSpacing };
    if (Number.isFinite(snapped.x) && Number.isFinite(snapped.y)) return snapped;
  }
  return raw;
}

function selectAt(event: PointerEvent) {
  const target = (event.target as Element).closest<SVGElement>("[data-entity-id]")?.dataset.entityId;
  if (!event.shiftKey) selected.clear();
  if (target) {
    if (selected.has(target)) selected.delete(target);
    else selected.add(target);
  }
  updateSelection();
  message(instructions());
}

function finishPolyline(closed: boolean) {
  appendShape({ kind: "polyline", points, closed });
  points = [];
  renderViewport();
  message(closed ? "Closed polyline created." : "Polyline created.");
}

function pointInput(position: Point) {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error("Coordinates exceed the numeric range.");
  const first = points[0];
  if (tool === "polyline") {
    const last = points.at(-1);
    if (last && last.x === position.x && last.y === position.y) throw new Error("Polyline has a duplicate vertex.");
    points.push(position);
  } else if (tool === "move") {
    if (!selected.size) throw new Error("Select geometry to move.");
    if (first) {
      move({ x: position.x - first.x, y: position.y - first.y });
      return;
    }
    points = [position];
  } else if (tool === "line" || tool === "rectangle" || tool === "circle") {
    if (!first) points = [position];
    else {
      appendShape(tool === "circle"
        ? { kind: "circle", center: first, radius: distance(first, position) }
        : { kind: tool, start: first, end: position });
      points = [];
      renderViewport();
      message(`${toolDefinitions[tool][0]} created.`);
      return;
    }
  }
  coordinateInput.placeholder = tool === "circle" && points.length ? "radius or x,y" : "x,y";
  renderPreview();
  message(instructions());
}

function move(delta: Point) {
  if (!selected.size) throw new Error("Select geometry to move.");
  execute({ type: "move", ids: [...selected], delta });
  setTool("select", false);
  message("Selection moved.");
}

function deleteSelection() {
  if (!selected.size) return;
  execute({ type: "delete", ids: [...selected] });
  message("Selection deleted.");
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
function scalar(text: string) {
  const value = Number(text);
  if (!decimal.test(text) || !Number.isFinite(value)) throw new Error(`Invalid number "${text}".`);
  return value;
}
function parsePoint(token: string): Point {
  const parts = token.split(",").map(part => part.trim());
  if (parts.length !== 2) throw new Error(`Expected X,Y coordinates, received "${token}".`);
  return { x: scalar(parts[0]), y: scalar(parts[1]) };
}
function coordinate(source: string) {
  if (source === "finish" || source === "close") {
    if (tool !== "polyline") throw new Error("Choose Polyline first.");
    finishPolyline(source === "close");
  } else if (tool === "circle" && points.length && !source.includes(",")) {
    appendShape({ kind: "circle", center: points[0], radius: scalar(source) });
    points = [];
    coordinateInput.placeholder = "x,y";
    renderViewport();
    message("Circle created.");
  } else {
    pointInput(parsePoint(source));
  }
}

function command(source: string) {
  const [name, ...args] = source.trim().replace(/\s*,\s*/g, ",").split(/\s+/);
  const keyword = name.toLowerCase();
  if (!keyword) return;
  if (keyword === "undo" || keyword === "redo") { undoOrRedo(keyword); return; }
  if (keyword === "delete") { deleteSelection(); return; }
  if (keyword === "fit") { fit(); return; }
  if (keyword === "finish" || keyword === "close") { coordinate(keyword); return; }
  if (keyword === "help") {
    message("line X,Y X,Y · polyline X,Y X,Y … [close] · circle X,Y radius · rectangle X,Y X,Y · move dX,dY · delete · fit · undo · redo");
    return;
  }
  if (Object.hasOwn(toolDefinitions, keyword) && !args.length) { setTool(keyword as Tool); return; }
  if (keyword === "move" && args.length === 1) { move(parsePoint(args[0])); return; }
  if ((keyword === "line" || keyword === "rectangle") && args.length === 2) {
    appendShape({ kind: keyword, start: parsePoint(args[0]), end: parsePoint(args[1]) });
  } else if (keyword === "circle" && args.length === 2) {
    appendShape({ kind: "circle", center: parsePoint(args[0]), radius: scalar(args[1]) });
  } else if (keyword === "polyline" && args.length >= 2) {
    const closed = args.at(-1)?.toLowerCase() === "close";
    appendShape({ kind: "polyline", points: (closed ? args.slice(0, -1) : args).map(parsePoint), closed });
  } else if (args.length === 0 && name.includes(",") && !coordinateForm.hidden) {
    coordinate(name);
    return;
  } else {
    throw new Error("Unknown command or arguments. Enter “help” for syntax.");
  }
  setTool("select", false);
  message(`${keyword[0].toUpperCase()}${keyword.slice(1)} created.`);
}

function replace(drawing: CadDocument, saved: boolean) {
  const view = fittedView(drawing);
  history.replace(drawing);
  generation++;
  center = view.center;
  scale = view.scale;
  if (saved) savedDocument = history.document;
  selected.clear();
  setTool("select", false);
  render();
}

function allowDiscard() {
  return history.document === savedDocument || window.confirm("Discard unsaved changes to this drawing?");
}

function fileName(extension: string, drawing = history.document) {
  const safe = drawing.name.replace(/[<>:"/\\|?*]/g, "_").trim().replace(/\.+$/, "");
  return `${safe || "Drawing"}.${extension}`;
}

function download(bytes: BlobPart, type: string, extension: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName(extension);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function addSample() {
  if (!allowDiscard()) return;
  const example = new History(createDocument("Mounting plate", "mm"));
  const layer: Layer = { id: "detail", name: "Machining", color: "#87d9ad", visible: true, locked: false };
  const shapes: (Shape & { layerId: string })[] = [
    { kind: "rectangle", start: { x: 0, y: 0 }, end: { x: 160, y: 100 }, layerId: "0" },
    { kind: "rectangle", start: { x: 7, y: 7 }, end: { x: 153, y: 93 }, layerId: "0" },
    { kind: "polyline", points: [{ x: 45, y: 29 }, { x: 115, y: 29 }, { x: 126, y: 40 }, { x: 126, y: 60 }, { x: 115, y: 71 }, { x: 45, y: 71 }, { x: 34, y: 60 }, { x: 34, y: 40 }], closed: true, layerId: layer.id },
    ...[[22, 22], [22, 78], [138, 22], [138, 78]].map(([x, y]): Shape & { layerId: string } => ({ kind: "circle", center: { x, y }, radius: 6.5, layerId: layer.id })),
  ];
  example.execute([{ type: "put-layer", layer }, ...shapes.map((item, i): CadCommand => ({
    type: "add", entity: { ...item, id: `sample-${i + 1}` },
  }))]);
  replace(example.document, false);
  message("Mounting plate sample opened.");
}

for (const toolKey of Object.keys(toolDefinitions) as Tool[]) {
  const [label, shortcut, path] = toolDefinitions[toolKey];
  const button = document.createElement("button");
  button.title = `${label} (${shortcut})`;
  button.dataset.testid = `tool-${toolKey}`;
  button.setAttribute("aria-label", label);
  const icon = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  icon.append(svg("path", { d: path }));
  button.append(icon, document.createTextNode(label));
  html("tools").append(button);
  toolButtons.set(toolKey, button);
  button.addEventListener("click", () => setTool(toolKey));
}

canvas.addEventListener("wheel", event => {
  event.preventDefault();
  const rect = canvas.getBoundingClientRect();
  zoom(Math.exp(-Math.max(-160, Math.min(160, event.deltaY)) / 350), event.clientX - rect.x, event.clientY - rect.y);
}, { passive: false });

canvas.addEventListener("pointerdown", event => {
  if (event.button === 1 || (event.button === 0 && (tool === "pan" || spaceHeld))) {
    event.preventDefault();
    panStart = { pointer: event.pointerId, x: event.clientX, y: event.clientY, center };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("panning");
    return;
  }
  if (event.button !== 0) return;
  if (tool === "select") { selectAt(event); return; }
  const rect = canvas.getBoundingClientRect();
  run(() => pointInput(snapped(toModel(event.clientX - rect.x, event.clientY - rect.y))));
});

canvas.addEventListener("pointermove", event => {
  if (panStart?.pointer === event.pointerId) {
    const x = panStart.center.x - (event.clientX - panStart.x) / scale;
    const y = panStart.center.y + (event.clientY - panStart.y) / scale;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      center = { x, y };
      renderViewport();
    }
  }
  const rect = canvas.getBoundingClientRect();
  const raw = toModel(event.clientX - rect.x, event.clientY - rect.y);
  html("cursor-position").textContent = `X ${raw.x.toFixed(3)}   Y ${raw.y.toFixed(3)}`;
  if (!panStart && tool !== "select" && tool !== "pan") {
    cursor = snapped(raw);
    renderPreview();
  }
});

function stopPan(event: PointerEvent) {
  if (panStart?.pointer !== event.pointerId) return;
  panStart = undefined;
  canvas.classList.remove("panning");
}
canvas.addEventListener("lostpointercapture", stopPan);
canvas.addEventListener("pointercancel", stopPan);
canvas.addEventListener("pointerleave", () => {
  cursor = undefined;
  snapMarker = undefined;
  renderPreview();
});
canvas.addEventListener("contextmenu", event => {
  if (tool !== "polyline" || points.length < 2) return;
  event.preventDefault();
  run(() => finishPolyline(false));
});

const resize = new ResizeObserver(([entry]) => {
  width = entry.contentRect.width;
  height = entry.contentRect.height;
  renderViewport();
});
resize.observe(canvas);

html("command-form").addEventListener("submit", event => {
  event.preventDefault();
  run(() => {
    command(commandInput.value);
    commandInput.value = "";
  });
});

coordinateForm.addEventListener("submit", event => {
  event.preventDefault();
  run(() => {
    coordinate(coordinateInput.value.trim().toLowerCase());
    coordinateInput.value = "";
  });
});

const layerForm = html<HTMLFormElement>("layer-form");
const layerName = html<HTMLInputElement>("layer-name");
html("add-layer").addEventListener("click", () => {
  layerForm.hidden = false;
  layerName.focus();
});
html("cancel-layer").addEventListener("click", () => { layerForm.hidden = true; });
layerForm.addEventListener("submit", event => {
  event.preventDefault();
  run(() => {
    const layer = { id: id("layer"), name: layerName.value.trim(), color: "#e6b98f", visible: true, locked: false };
    execute([{ type: "put-layer", layer }, { type: "activate-layer", id: layer.id }]);
    layerName.value = "";
    layerForm.hidden = true;
    html("add-layer").focus();
    message(`Layer "${layer.name}" created.`);
  });
});

nameInput.addEventListener("change", () => {
  run(() => execute({ type: "rename", name: nameInput.value.trim() }));
  nameInput.value = history.document.name;
});
unitsInput.addEventListener("change", () => {
  run(() => execute({ type: "set-units", units: unitsInput.value as Unit }));
  message(`Drawing units · ${history.document.units}. Coordinate values are unchanged.`);
});
gridInput.addEventListener("change", () => {
  const next = gridInput.valueAsNumber;
  if (!Number.isFinite(next) || next < 0.000001) {
    gridInput.value = String(gridSpacing);
    message("Grid spacing must be at least 0.000001.", true);
    return;
  }
  gridSpacing = next;
  renderViewport();
});
html("sample").addEventListener("click", addSample);
html("new-native").addEventListener("click", () => {
  if (!allowDiscard()) return;
  replace(createDocument(), true);
  message("New drawing.");
});
html("open-native").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  try {
    if (file.size > 32 * 1024 * 1024) throw new Error("Open supports files up to 32 MiB.");
    const source = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    if (/\.dxf$/i.test(file.name)) {
      const { document: drawing, warnings } = readDxf(source, file.name.replace(/\.dxf$/i, ""));
      if (!allowDiscard()) return;
      replace(drawing, false);
      message(`DXF import · ${dxfImportCoverage}${warnings.length ? ` ${warnings.join(" ")}` : ""}`);
    } else {
      const drawing = parseDocument(source);
      if (!allowDiscard()) return;
      replace(drawing, true);
      message(`Opened "${drawing.name}".`);
    }
  } catch (error) {
    message(error instanceof Error ? error.message : String(error), true);
  }
});

type NativeSaveWindow = Window & {
  cadDesktop?: { saveNative(name: string, source: string): Promise<boolean> };
  showSaveFilePicker?(options: {
    suggestedName: string;
    types: { description: string; accept: Record<string, string[]> }[];
  }): Promise<FileSystemFileHandle>;
};

async function saveNative() {
  if (saving) return;
  const drawing = history.document;
  const version = generation;
  const environment: NativeSaveWindow = window;
  const saveButton = html<HTMLButtonElement>("save-native");
  saving = true;
  saveButton.disabled = true;
  try {
    const source = serializeDocument(drawing);
    const suggestedName = fileName("cadstudio", drawing);
    if (environment.cadDesktop) {
      if (!await environment.cadDesktop.saveNative(suggestedName, source)) {
        message("Save canceled.");
        return;
      }
    } else if (environment.showSaveFilePicker) {
      const handle = await environment.showSaveFilePicker({
        suggestedName,
        types: [{ description: "CAD Studio drawing", accept: { "application/json": [".cadstudio"] } }],
      });
      const writer = await handle.createWritable();
      try {
        await writer.write(source);
        await writer.close();
      } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
      }
    } else {
      download(source, "application/json", "cadstudio");
      message("Native drawing download started. Check your downloads for completion.");
      return;
    }
    if (version === generation) {
      savedDocument = drawing;
      render();
      message(history.document === drawing ? "Drawing saved." : "Drawing saved. Newer edits are unsaved.");
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") message("Save canceled.");
    else message(error instanceof Error ? error.message : String(error), true);
  } finally {
    saving = false;
    saveButton.disabled = false;
  }
}
html("save-native").addEventListener("click", () => void saveNative());
html("delete").addEventListener("click", () => run(deleteSelection));
html("undo").addEventListener("click", () => undoOrRedo("undo"));
html("redo").addEventListener("click", () => undoOrRedo("redo"));
html("zoom-in").addEventListener("click", () => zoom(1.35));
html("zoom-out").addEventListener("click", () => zoom(1 / 1.35));
html("fit").addEventListener("click", () => run(fit));
html("export").addEventListener("click", () => exportDialog.showModal());

for (const format of ["dxf", "svg", "pdf"] as const) {
  html(`export-${format}`).addEventListener("click", async event => {
    const button = event.currentTarget as HTMLButtonElement;
    button.disabled = true;
    const drawing = history.document;
    const scale = Number(html<HTMLSelectElement>("export-scale").value);
    try {
      if (format === "dxf") {
        const { source, warnings } = writeDxf(drawing);
        download(source, "application/dxf", format);
        message(warnings.length ? `DXF export started. ${warnings.join(" ")}` : "DXF download started.");
      } else {
        const { plotSvg, plotPdf } = await import("./plot.ts");
        if (format === "svg") download(plotSvg(drawing, scale), "image/svg+xml", format);
        else download(new Uint8Array(await plotPdf(drawing, scale)).buffer, "application/pdf", format);
        message(`${format.toUpperCase()} download started at 1:${scale}. Print at actual size.`);
      }
      exportDialog.close();
    } catch (error) {
      exportDialog.close();
      message(error instanceof Error ? error.message : String(error), true);
    } finally {
      button.disabled = false;
    }
  });
}

window.addEventListener("keydown", event => {
  const key = event.key.toLowerCase();
  if (exportDialog.open) return;
  if (key === "escape") {
    setTool("select");
    return;
  }
  const editing = event.target instanceof HTMLElement && event.target.matches("input, select, textarea, [contenteditable]");
  if ((event.metaKey || event.ctrlKey) && key === "s") {
    event.preventDefault();
    void saveNative();
    return;
  }
  if (editing) return;
  if ((event.metaKey || event.ctrlKey) && key === "z") {
    event.preventDefault();
    undoOrRedo(event.shiftKey ? "redo" : "undo");
  } else if ((event.metaKey || event.ctrlKey) && key === "y") {
    event.preventDefault();
    undoOrRedo("redo");
  } else if (key === "delete" || key === "backspace") {
    event.preventDefault();
    run(deleteSelection);
  } else if (key === "enter" && tool === "polyline" && points.length && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    run(() => finishPolyline(false));
  } else if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    spaceHeld = true;
  } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
    const match = (Object.keys(toolDefinitions) as Tool[]).find(item => toolDefinitions[item][1].toLowerCase() === key);
    if (match) setTool(match);
  }
});
window.addEventListener("keyup", event => { if (event.code === "Space") spaceHeld = false; });
window.addEventListener("blur", () => { spaceHeld = false; });
window.addEventListener("beforeunload", event => {
  if (history.document === savedDocument) return;
  event.preventDefault();
});

setTool("select");
render();
