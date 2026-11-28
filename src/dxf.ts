import { createDocument, validateDocument, type CadDocument, type Entity, type Layer, type Point, type Shape, type Unit } from "./cad.ts";

import { arcEndAngle, arcFromAngles } from "./geometry.ts";
import { normalizeAngle } from "./angles.ts";
import { CAD_TEXT_FONT, layoutText, UnsupportedTextError } from "./typography.ts";

type Pair = readonly [code: number, text: string];
const units: Readonly<Record<number, Unit>> = { 1: "in", 2: "ft", 4: "mm", 5: "cm", 6: "m" };
const palette: Readonly<Record<number, string>> = {
  1: "#ff0000", 2: "#ffff00", 3: "#00ff00", 4: "#00ffff",
  5: "#0000ff", 6: "#ff00ff", 7: "#ffffff", 8: "#808080", 9: "#c0c0c0",
};
export const dxfImportCoverage = "DXF imports planar LINE, CIRCLE, ARC, straight or bulged LWPOLYLINE and basic TEXT in model space, with supported units and basic layer settings."
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function scan(source: string): Pair[] {
  if (source.includes("\0")) throw new Error("Binary DXF is unsupported. Open an ASCII DXF.");
  const lines = source.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  while (lines.length && !lines.at(-1)?.trim()) lines.pop();
  if (!lines.length || lines.length % 2) throw new Error("DXF must contain complete group-code/value pairs.");
  const pairs: Pair[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const code = lines[i].trim();
    if (!/^\d{1,4}$/.test(code) || Number(code) > 1071) throw new Error(`Invalid DXF group code at line ${i + 1}.`);
    if (Number(code) !== 999) pairs.push([Number(code), lines[i + 1]]);
  }
  return pairs;
}

function sections(pairs: Pair[]): Map<string, Pair[]> {
  const result = new Map<string, Pair[]>();
  let i = 0;
  while (i < pairs.length) {
    const [code, rawValue] = pairs[i++];
    const value = rawValue.trim();
    if (code === 0 && value === "EOF" && i === pairs.length) return result;
    const header = pairs[i++];
    if (code !== 0 || value !== "SECTION" || header?.[0] !== 2 || !header[1].trim()) throw new Error("Malformed DXF section.");
    const name = header[1].trim();
    if (result.has(name)) throw new Error(`Duplicate DXF ${name} section.`);
    const start = i;
    while (i < pairs.length && !(pairs[i][0] === 0 && pairs[i][1].trim() === "ENDSEC")) {
      if (pairs[i][0] === 0 && (pairs[i][1].trim() === "SECTION" || pairs[i][1].trim() === "EOF")) throw new Error(`Unclosed DXF ${name} section.`);
      i++;
    }
    if (i >= pairs.length) throw new Error(`Unclosed DXF ${name} section.`);
    result.set(name, pairs.slice(start, i++));
  }
  throw new Error("DXF is missing its EOF marker.");
}

function* records(pairs: Pair[]) {
  let start = 0;
  while (start < pairs.length) {
    if (pairs[start][0] !== 0) throw new Error("Malformed DXF record.");
    let next = start + 1;
    while (next < pairs.length && pairs[next][0] !== 0) next++;
    yield { type: pairs[start][1].trim(), groups: pairs.slice(start + 1, next) };
    start = next;
  }
}

function rawText(groups: Pair[], code: number): string | undefined {
  return groups.find(pair => pair[0] === code)?.[1];
}

function text(groups: Pair[], code: number): string | undefined {
  return rawText(groups, code)?.trim();
}

function value(raw: string | undefined, code: number, fallback?: number): number {
  if (raw === undefined && fallback !== undefined) return fallback;
  raw = raw?.trim();
  const number = Number(raw);
  if (raw === undefined || !decimal.test(raw) || !Number.isFinite(number)) throw new Error(`Invalid or missing DXF group ${code} value.`);
  return number;
}

function integer(raw: string | undefined, code: number, fallback?: number): number {
  const number = value(raw, code, fallback);
  if (!Number.isSafeInteger(number)) throw new Error(`DXF group ${code} requires an integer.`);
  return number;
}

function coordinate(groups: Pair[], x: number, y: number): Point {
  return { x: value(text(groups, x), x), y: value(text(groups, y), y) };
}

function headerValue(groups: Pair[], name: string, code: number): string | undefined {
  const i = groups.findIndex(pair => pair[0] === 9 && pair[1].trim() === name);
  if (i < 0) return;
  for (let j = i + 1; j < groups.length && groups[j][0] !== 9; j++) if (groups[j][0] === code) return groups[j][1].trim();
}

function polyline(groups: Pair[]): Shape {
  const vertices: { x: number; y?: number; bulge?: number }[] = [];
  for (const [code, raw] of groups) {
    if (code === 10) {
      vertices.push({ x: value(raw, code) });
    } else if (code === 20 || code === 42) {
      const vertex = vertices.at(-1);
      const field = code === 20 ? "y" : "bulge";
      if (!vertex || vertex[field] !== undefined) throw new Error(`DXF polyline has misplaced or duplicate vertex group ${code}.`);
      vertex[field] = value(raw, code);
    }
  }
  if (integer(text(groups, 90), 90) !== vertices.length) throw new Error("DXF polyline vertex count does not match the data.");
  return {
    kind: "polyline",
    vertices: vertices.map(({ x, y, bulge }) => {
      if (y === undefined) throw new Error("DXF polyline vertex is missing Y.");
      return { point: { x, y }, bulge: bulge ?? 0 };
    }),
    closed: Boolean(integer(text(groups, 70), 70, 0) & 1),
  };
}

function usesDxfTextCodes(content: string): boolean {
  return /%%|\\U\+|\^/i.test(content);
}

export function readDxf(source: string, name = "Imported DXF"): { document: CadDocument; warnings: string[] } {
  const sets = sections(scan(source));
  const body = sets.get("ENTITIES");
  if (!body) throw new Error("DXF is missing its ENTITIES section.");
  const warnings = new Set<string>();
  const skipped = new Map<string, number>();
  const skip = (reason: string) => skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  const header = sets.get("HEADER") ?? [];
  const version = /^AC(\d{4})$/.exec(headerValue(header, "$ACADVER", 1) ?? "");
  const supportsUtf8 = version !== null && Number(version[1]) >= 1021;
  const unitCode = integer(headerValue(header, "$INSUNITS", 70), 70, 0);
  const unit = units[unitCode] ?? "mm";
  if (!Object.hasOwn(units, unitCode)) warnings.add(`DXF units (${unitCode}) are unspecified or unsupported. Millimeters were assumed.`);
  if (header.some(([code, name]) => code === 9 && !["$ACADVER", "$DWGCODEPAGE", "$INSUNITS", "$CLAYER"].includes(name.trim()))) {
    warnings.add("Additional DXF drawing settings were omitted.");
  }
  const base = createDocument(name, unit);
  const layers = new Map<string, Layer>();
  let nextLayer = 1;
  let nextEntity = 1;
  let table: string | undefined;
  let standardStyleIsBasic = true;
  const tables = new Set<string>();
  for (const { type, groups } of records(sets.get("TABLES") ?? [])) {
    if (type === "TABLE") {
      if (table !== undefined) throw new Error(`Unclosed DXF table "${table}".`);
      const name = text(groups, 2);
      if (!name || tables.has(name)) throw new Error("Invalid or duplicate DXF table name.");
      tables.add(name);
      table = name;
      continue;
    }
    if (type === "ENDTAB") {
      if (table === undefined) throw new Error("DXF contains a table terminator outside a table.");
      table = undefined;
      continue;
    }
    if (table === undefined || type !== table) throw new Error(`Unexpected DXF table record "${type}".`);
    if (table === "STYLE" && text(groups, 2)?.toUpperCase() === "STANDARD") {
      standardStyleIsBasic = (integer(text(groups, 70), 70, 0) & 5) === 0 &&
        integer(text(groups, 71), 71, 0) === 0 && value(text(groups, 41), 41, 1) === 1 &&
        value(text(groups, 50), 50, 0) === 0 && !text(groups, 4);
    }
    if (table !== "LAYER") continue;
    const name = text(groups, 2);
    if (!name) throw new Error("DXF layer has no name.");
    const key = name.toLowerCase();
    if (layers.has(key)) throw new Error(`Duplicate DXF layer "${name}".`);
    const flag = integer(text(groups, 70), 70, 0);
    const aci = integer(text(groups, 62), 62, 7);
    const rawColor = text(groups, 420);
    let color = palette[Math.abs(aci)] ?? "#ffffff";
    if (rawColor !== undefined) {
      const trueColor = integer(rawColor, 420);
      if (trueColor < 0 || trueColor > 0xffffff) throw new Error("Invalid DXF layer true color.");
      color = `#${trueColor.toString(16).padStart(6, "0")}`;
    } else if (!Object.hasOwn(palette, Math.abs(aci))) warnings.add("Some indexed layer colors were replaced with white.");
    if ((text(groups, 6) ?? "CONTINUOUS").toUpperCase() !== "CONTINUOUS") warnings.add("Layer linetypes were omitted.");
    if (text(groups, 290) === "0" || (text(groups, 370) !== undefined && text(groups, 370) !== "-3") || text(groups, 440) !== undefined) {
      warnings.add("Layer plot, lineweight or transparency settings were omitted.");
    }
    if (flag & ~5) warnings.add("Additional layer flags were omitted.");
    layers.set(key, { id: key === "0" ? "0" : `dxf-layer-${nextLayer++}`, name, color, visible: aci >= 0 && !(flag & 1), locked: Boolean(flag & 4) });
  }
  if (table !== undefined) throw new Error(`Unclosed DXF table "${table}".`);
  if ([...tables].some(name => !["LAYER", "LTYPE", "BLOCK_RECORD"].includes(name))) warnings.add("Additional DXF symbol tables were omitted.");
  if (!layers.has("0")) layers.set("0", base.layers[0]);
  const entities: Entity[] = [];
  const usedHandles = new Set<string>();
  for (const { type, groups } of records(body)) {
    if (!["LINE", "CIRCLE", "ARC", "LWPOLYLINE", "TEXT"].includes(type)) { skip(type || "unnamed entity"); continue; }
    if (integer(text(groups, 67), 67, 0) !== 0 || (text(groups, 410) ?? "Model").toLowerCase() !== "model") { skip("paper-space entities"); continue; }
    if (groups.some(([code, raw]) => [30, 31, 38, 39, 210, 220, 230].includes(code) && value(raw, code) !== (code === 230 ? 1 : 0))) {
      skip(`non-planar ${type} geometry`);
      continue;
    }
    if (type === "LWPOLYLINE" && groups.some(([code, raw]) => [40, 41, 43].includes(code) && value(raw, code) !== 0)) {
      skip("LWPOLYLINE with widths");
      continue;
    }
    if (type === "LWPOLYLINE" && (integer(text(groups, 70), 70, 0) & ~1)) warnings.add("Polyline linetype flags were omitted.");

    let importedText: Extract<Shape, { kind: "text" }> | undefined;
    if (type === "TEXT") {
      if (
        !standardStyleIsBasic || (text(groups, 7) ?? "STANDARD").toUpperCase() !== "STANDARD" ||
        [71, 72, 73].some(code => integer(text(groups, code), code, 0) !== 0) ||
        value(text(groups, 41), 41, 1) !== 1 || value(text(groups, 51), 51, 0) !== 0
      ) { skip("TEXT with unsupported style, alignment, width, or mirroring"); continue; }
      const content = rawText(groups, 1);
      if (content === undefined) throw new Error("DXF TEXT has no content (group 1).");
      if (!supportsUtf8 && /[^\x00-\x7F]/.test(content)) { skip("non-ASCII TEXT without a UTF-8 DXF version"); continue; }
      if (usesDxfTextCodes(content)) { skip("TEXT with unsupported DXF control sequences"); continue; }
      importedText = {
        kind: "text", position: coordinate(groups, 10, 20), text: content, height: value(text(groups, 40), 40),
        rotation: normalizeAngle(value(text(groups, 50), 50, 0)), fontId: CAD_TEXT_FONT,
      };
      if (importedText.height <= 0) throw new Error("DXF TEXT height must be positive.");
      try { layoutText(importedText); }
      catch (error) {
        if (!(error instanceof UnsupportedTextError)) throw error;
        skip("TEXT with unsupported glyphs or content");
        continue;
      }
    }
    if (integer(text(groups, 60), 60, 0) !== 0) { skip("invisible entities"); continue; }
    if (
      groups.some(([code]) => [420, 430, 440, 347, 390, 48, 284].includes(code) || code >= 1000) ||
      (text(groups, 6) ?? "BYLAYER").toUpperCase() !== "BYLAYER" ||
      integer(text(groups, 62), 62, 256) !== 256 || integer(text(groups, 370), 370, -1) !== -1
    ) warnings.add("Entity styling or extended metadata was omitted.");
    const layerName = text(groups, 8) ?? "0";
    const layerKey = layerName.toLowerCase();
    let layer = layers.get(layerKey);
    if (!layer) {
      layer = { ...base.layers[0], id: `dxf-layer-${nextLayer++}`, name: layerName };
      layers.set(layerKey, layer);
      warnings.add("Missing layer definitions were replaced with default layer settings.");
    }
    const handle = text(groups, 5);
    if (handle && !/^[\da-f]+$/i.test(handle)) throw new Error("Invalid DXF entity handle.");
    const id = handle ? `dxf-h-${handle.toUpperCase()}` : `dxf-entity-${nextEntity++}`;
    if (usedHandles.has(id)) throw new Error("Duplicate DXF entity handle.");
    usedHandles.add(id);
    const shape: Shape = importedText ?? (type === "LINE" ? { kind: "line", start: coordinate(groups, 10, 20), end: coordinate(groups, 11, 21) } :
      type === "CIRCLE" ? { kind: "circle", center: coordinate(groups, 10, 20), radius: value(text(groups, 40), 40) } :
      type === "ARC" ? arcFromAngles(coordinate(groups, 10, 20), value(text(groups, 40), 40), value(text(groups, 50), 50), value(text(groups, 51), 51)) :
      polyline(groups));
    if (importedText) warnings.add("DXF text was rendered with the bundled Noto Sans font. Source font metrics may differ.");
    entities.push({ ...shape, id, layerId: layer.id });
  }

  const blocks = sets.get("BLOCKS") ?? [];
  if (blocks.length) {
    let content = false;
    for (const { type } of records(blocks)) if (type !== "BLOCK" && type !== "ENDBLK") content = true;
    if (content) warnings.add("Block definitions were omitted.");
  }
  if ((sets.get("OBJECTS")?.length ?? 0) > 0 || (sets.get("CLASSES")?.length ?? 0) > 0) warnings.add("DXF object and class metadata was omitted.");
  for (const section of sets.keys()) {
    if (!["HEADER", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS", "CLASSES"].includes(section)) warnings.add(`DXF ${section} section was omitted.`);
  }
  if (skipped.size) warnings.add(`Skipped ${Array.from(skipped, ([reason, count]) => `${count} × ${reason}`).join(", ")}.`);
  const active = headerValue(header, "$CLAYER", 8);
  const activeLayerId = active === undefined ? base.activeLayerId : layers.get(active.toLowerCase())?.id;
  if (!activeLayerId) warnings.add("The DXF current layer is missing. Layer 0 was selected.");
  return { document: validateDocument({ ...base, activeLayerId: activeLayerId ?? base.activeLayerId, layers: [...layers.values()], entities }), warnings: [...warnings] };
}

export function writeDxf(document: CadDocument): { source: string; warnings: string[] } {
  document = validateDocument(document);
  const output: (number | string)[] = [];
  const add = (...arguments_: (number | string)[]) => { for (const item of arguments_) output.push(item); };
  const start = (section: string) => add(0, "SECTION", 2, section);
  const end = () => add(0, "ENDSEC");
  const coords = (point: Point, index = 0) => add(10 + index, point.x, 20 + index, point.y);
  const layerNames = new Map<string, string>();
  const warnings = new Set<string>();
  const encoder = new TextEncoder();
  let omittedDimensions = 0;
  const entities = document.entities.filter((item): item is Exclude<Entity, { kind: "dimension" }> => {
    if (item.kind === "dimension") {
      omittedDimensions++;
      return false;
    }
    if (item.kind !== "text") return true;
    if (usesDxfTextCodes(item.text) || encoder.encode(item.text).length > 255) {
      warnings.add("Some text was omitted because it exceeded 255 UTF-8 bytes or contained DXF text control syntax.");
      return false;
    }
    warnings.add("DXF text uses the receiver’s Standard font. Appearance can differ from Noto Sans.");
    return true;
  });
  if (omittedDimensions) warnings.add(`DXF export omitted ${omittedDimensions} dimension ${omittedDimensions === 1 ? "annotation" : "annotations"}. Native, SVG and PDF retain them.`);
  const hasText = entities.some(item => item.kind === "text");
  const unit = Object.entries(units).find(([, unit]) => unit === document.units)?.[0];
  const active = document.layers.find(layer => layer.id === document.activeLayerId)!;
  if (document.layers.length > 32767) throw new Error("DXF supports at most 32767 layers in this export.");
  for (const layer of document.layers) {
    if (/[<>/\\":;?*|=,`]/.test(layer.name) || layer.name.trim() !== layer.name || layer.name.length > 255) {
      throw new Error(`Layer "${layer.name}" has a name that cannot be exported to DXF.`);
    }
    layerNames.set(layer.id, layer.name);
  }
  let lastHandle = 0x1f;
  const handle = () => (++lastHandle).toString(16).toUpperCase();
  const hasLayerZero = document.layers.some(layer => layer.name === "0");
  const layers = hasLayerZero ? document.layers : [createDocument().layers[0], ...document.layers];
  if (!hasLayerZero) warnings.add("Required DXF layer 0 was added.");
  const layerHandle = handle();
  const typeTableHandle = handle();
  const blockTableHandle = handle();
  const styleTableHandle = hasText ? handle() : "";
  const modelRecordHandle = handle();
  const paperRecordHandle = handle();
  start("HEADER");
  add(9, "$ACADVER", 1, "AC1021", 9, "$INSUNITS", 70, unit!, 9, "$CLAYER", 8, active.name);
  end();
  start("TABLES");
  add(0, "TABLE", 2, "LTYPE", 5, typeTableHandle, 100, "AcDbSymbolTable", 70, 1);
  add(0, "LTYPE", 5, handle(), 330, typeTableHandle, 100, "AcDbSymbolTableRecord", 100, "AcDbLinetypeTableRecord",
    2, "CONTINUOUS", 70, 0, 3, "Solid line", 72, 65, 73, 0, 40, 0);
  add(0, "ENDTAB");
  if (hasText) {
    add(0, "TABLE", 2, "STYLE", 5, styleTableHandle, 100, "AcDbSymbolTable", 70, 1);
    add(0, "STYLE", 5, handle(), 330, styleTableHandle, 100, "AcDbSymbolTableRecord", 100, "AcDbTextStyleTableRecord",
      2, "STANDARD", 70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, 2.5, 3, "txt", 4, "");
    add(0, "ENDTAB");
  }
  add(0, "TABLE", 2, "LAYER", 5, layerHandle, 100, "AcDbSymbolTable", 70, layers.length);
  for (const layer of layers) {
    add(0, "LAYER", 5, handle(), 330, layerHandle, 100, "AcDbSymbolTableRecord", 100, "AcDbLayerTableRecord",
      2, layer.name, 70, layer.locked ? 4 : 0, 62, layer.visible ? 7 : -7, 6, "CONTINUOUS", 420, Number.parseInt(layer.color.slice(1), 16));
  }
  add(0, "ENDTAB", 0, "TABLE", 2, "BLOCK_RECORD", 5, blockTableHandle, 100, "AcDbSymbolTable", 70, 2);
  for (const [name, reference] of [["*Model_Space", modelRecordHandle], ["*Paper_Space", paperRecordHandle]]) {
    add(0, "BLOCK_RECORD", 5, reference, 330, blockTableHandle, 100, "AcDbSymbolTableRecord", 100, "AcDbBlockTableRecord", 2, name);
  }
  add(0, "ENDTAB");
  end();
  start("BLOCKS");
  for (const [name, reference] of [["*Model_Space", modelRecordHandle], ["*Paper_Space", paperRecordHandle]]) {
    add(0, "BLOCK", 5, handle(), 330, reference, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockBegin",
      2, name, 70, 0, 10, 0, 20, 0, 30, 0, 3, name, 1, "",
      0, "ENDBLK", 5, handle(), 330, reference, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockEnd");
  }
  end();
  start("ENTITIES");
  for (const item of entities) {
    const type = item.kind === "polyline" ? "LWPOLYLINE" : item.kind.toUpperCase();
    add(0, type, 5, handle(), 330, modelRecordHandle, 100, "AcDbEntity", 8, layerNames.get(item.layerId)!);
    if (item.kind === "line") {
      add(100, "AcDbLine"); coords(item.start); add(30, 0); coords(item.end, 1); add(31, 0);
    } else if (item.kind === "circle" || item.kind === "arc") {
      add(100, "AcDbCircle"); coords(item.center); add(30, 0, 40, item.radius);
      if (item.kind === "arc") add(100, "AcDbArc", 50, item.startAngle, 51, arcEndAngle(item));
    } else if (item.kind === "text") {
      add(100, "AcDbText"); coords(item.position);
      add(30, 0, 40, item.height, 1, item.text, 50, item.rotation, 7, "STANDARD", 100, "AcDbText", 73, 0);
    } else {
      add(100, "AcDbPolyline", 90, item.vertices.length, 70, item.closed ? 1 : 0);
      for (const vertex of item.vertices) {
        coords(vertex.point);
        if (vertex.bulge !== 0) add(42, vertex.bulge);
      }
    }
  }
  end();
  add(0, "EOF");
  warnings.add("Native document name and entity IDs are not retained in DXF.");
  return { source: `${output.join("\n")}\n`, warnings: [...warnings] };
}
