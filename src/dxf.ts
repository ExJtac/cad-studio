import { createControlSpline, expandPeriodicSpline, type Spline, type SplineExchange, type SplineForm } from "./spline.ts";
import { createFitSpline } from "./spline-fit.ts";
import { drawingUnitCodes as units, indexedLayerColors as palette, usesDxfTextCodes } from "./exchange-facts.ts";
import { signedBasis } from "./orientation.ts";
import { propagateBlockOmissions } from "./block-graph.ts";
import { ellipseEndParameter, ellipseParameterDifference, fullTurn, isFullEllipse, normalizeEllipseParameter, type Ellipse } from "./ellipse.ts";
import { blockNameKey } from "./blocks.ts";
import { createDocument, validateDocument, type BlockDefinition, type BlockInstance, type CadDocument, type Entity, type Layer, type Point, type PrimitiveEntity, type Shape, type Unit } from "./cad.ts";

import { arcEndAngle, arcFromAngles } from "./geometry.ts";
import { normalizeAngle } from "./angles.ts";
import { CAD_TEXT_FONT, layoutText, UnsupportedTextError } from "./typography.ts";

import { GeometryDomainError } from "./analytic.ts";
import type { Polyline } from "./polyline.ts";
import { normalizePolylineWidth, polylineWidthInk } from "./polyline-width.ts";

type Pair = readonly [code: number, text: string];
export const dxfImportCoverage = "DXF imports planar LINE, CIRCLE, ARC, ELLIPSE, SPLINE, straight or bulged LWPOLYLINE and basic TEXT in model space, plus named planar blocks and uniform inserts, with supported units and basic layer settings."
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

function polyline(groups: Pair[]): Polyline {
  const constants = groups.filter(([code]) => code === 43);
  if (constants.length > 1) throw new Error("DXF polyline has duplicate constant widths.");
  const constant = value(constants[0]?.[1], 43, 0);
  const vertices: { x: number; y?: number; bulge?: number; start?: number; end?: number }[] = [];
  for (const [code, raw] of groups) {
    if (code === 10) {
      vertices.push({ x: value(raw, code) });
    } else if (code === 20 || code === 40 || code === 41 || code === 42) {
      const vertex = vertices.at(-1);
      const field = code === 20 ? "y" : code === 40 ? "start" : code === 41 ? "end" : "bulge";
      if (!vertex || vertex[field] !== undefined) throw new Error(`DXF polyline has misplaced or duplicate vertex group ${code}.`);
      vertex[field] = value(raw, code);
    }
  }
  if (integer(text(groups, 90), 90) !== vertices.length) throw new Error("DXF polyline vertex count does not match the data.");
  if (constant !== 0 && vertices.some(({ start, end }) => (start ?? 0) !== 0 || (end ?? 0) !== 0)) {
    throw new GeometryDomainError("Ambiguous simultaneous constant and variable polyline widths.");
  }
  const result: Polyline = {
    kind: "polyline",
    vertices: vertices.map(({ x, y, bulge, start, end }) => {
      if (y === undefined) throw new Error("DXF polyline vertex is missing Y.");
      const width = normalizePolylineWidth(constant || (start ?? 0), constant || (end ?? 0));
      return { point: { x, y }, bulge: bulge ?? 0, ...(width ? { width } : {}) };
    }),
    closed: Boolean(integer(text(groups, 70), 70, 0) & 1),
  };
  polylineWidthInk(result);
  return result;
}

function readEllipse(groups: Pair[]): Ellipse {
  const start = value(text(groups, 41), 41, 0);
  const end = value(text(groups, 42), 42, fullTurn);
  const delta = end - start;
  if (delta === 0 || delta > fullTurn || delta <= -fullTurn || !Number.isFinite(delta)) {
    throw new Error("Invalid DXF ellipse parameter interval.");
  }
  return { kind: "ellipse", center: coordinate(groups, 10, 20), majorAxis: coordinate(groups, 11, 21),
    ratio: value(text(groups, 40), 40), startParameter: delta === fullTurn ? 0 : normalizeEllipseParameter(start),
    sweepParameter: delta === fullTurn ? fullTurn : ellipseParameterDifference(end, start) };
}

function splinePoints(groups: readonly Pair[], xCode: number): Point[] {
  const result: Point[] = [];
  let x: number | undefined;
  let y: number | undefined;
  let zSeen = false;
  const finish = () => {
    if (x === undefined) return;
    if (y === undefined) throw new GeometryDomainError("SPLINE point has incomplete coordinates.");
    result.push({ x, y });
  };
  for (const [code, raw] of groups) {
    if (code === xCode) {
      finish();
      x = value(raw, code);
      y = undefined;
      zSeen = false;
    } else if (code === xCode + 10) {
      if (x === undefined || y !== undefined) throw new GeometryDomainError("SPLINE coordinate groups are out of order.");
      y = value(raw, code);
    } else if (code === xCode + 20) {
      if (x === undefined || y === undefined || zSeen) throw new GeometryDomainError("SPLINE coordinate groups are out of order.");
      if (value(raw, code) !== 0) throw new GeometryDomainError("Nonplanar SPLINE geometry.");
      zSeen = true;
    }
  }
  finish();
  return result;
}

function readSpline(groups: Pair[]): Spline {
  const flags = integer(text(groups, 70), 70, 0);
  const normal = text(groups, 230);
  const normalZ = normal === undefined ? undefined : value(normal, 230);
  if (value(text(groups, 210), 210, 0) !== 0 || value(text(groups, 220), 220, 0) !== 0 ||
      (normalZ !== undefined && normalZ !== -1 && normalZ !== 1)) {
    throw new GeometryDomainError("Nonplanar SPLINE normal.");
  }
  if (flags < 0 || (flags & ~31) !== 0) throw new GeometryDomainError("Unsupported SPLINE flags.");
  const degree = integer(text(groups, 71), 71);
  const form: SplineForm = flags & 2 ? "periodic" : flags & 1 ? "closed" : "open";
  const controls = splinePoints(groups, 10);
  const fitPoints = splinePoints(groups, 11);
  const start = splinePoints(groups, 12);
  const end = splinePoints(groups, 13);
  if (start.length > 1 || end.length > 1) throw new GeometryDomainError("SPLINE has duplicate endpoint tangents.");
  const startTangent = start[0];
  const endTangent = end[0];
  const values = (code: number) => groups.filter(pair => pair[0] === code).map(pair => value(pair[1], code));
  const knots = values(40);
  const weights = values(41);
  for (const [code, count] of [[72, knots.length], [73, controls.length], [74, fitPoints.length]]) {
    if (integer(text(groups, code), code) !== count) throw new GeometryDomainError("SPLINE count does not match its supplied data.");
  }
  const tolerance = (code: number): number | undefined => {
    const raw = text(groups, code);
    if (raw === undefined) return;
    const parsed = value(raw, code);
    if (parsed < 0) throw new GeometryDomainError("SPLINE tolerance cannot be negative.");
    return parsed;
  };
  const fitTolerance = tolerance(44);
  const knotTolerance = tolerance(42);
  const controlTolerance = tolerance(43);
  const exchange: SplineExchange = {
    fitPoints,
    ...(normalZ === undefined ? {} : { normalZ }),
    ...(startTangent ? { startTangent } : {}), ...(endTangent ? { endTangent } : {}),
    ...(fitTolerance === undefined ? {} : { fitTolerance }),
    ...(knotTolerance === undefined ? {} : { knotTolerance }),
    ...(controlTolerance === undefined ? {} : { controlTolerance }),
  };
  if (!controls.length) {
    if (degree !== 3 || knots.length || weights.length) throw new GeometryDomainError("Only cubic fit-only SPLINE geometry can be constructed from DXF.");
    const constructed = createFitSpline({ points: fitPoints, parameterization: "chord", tolerance: fitTolerance ?? 0,
      ...(startTangent ? { startTangent } : {}), ...(endTangent ? { endTangent } : {}) }, form);
    const { fit: _constructionPolicy, ...geometry } = constructed;
    return { ...geometry, exchange };
  }
  const sourceWeights = weights.length ? weights : controls.map(() => 1);
  const count = controls.length;
  if (form !== "periodic" || knots.length === count + 1) {
    return { ...createControlSpline(controls, degree, { form, knots, weights: sourceWeights }), exchange };
  }
  const unique = count - degree;
  if (unique < 2 || knots.length !== count + degree + 1 || sourceWeights.length !== count) {
    throw new GeometryDomainError("Unsupported expanded periodic SPLINE knot encoding.");
  }
  const compact = createControlSpline(controls.slice(0, unique), degree, {
    form, knots: knots.slice(degree, count + 1), weights: sourceWeights.slice(0, unique),
  });
  const expanded = expandPeriodicSpline(compact);
  if (knots.some((knot, i) => knot !== expanded.knots[i]) || controls.some(({ x, y }, i) =>
      x !== expanded.controlPoints[i].x || y !== expanded.controlPoints[i].y || sourceWeights[i] !== expanded.weights[i])) {
    throw new GeometryDomainError("The expanded periodic SPLINE does not match its repeated knots, controls and weights.");
  }
  return { ...compact, exchange };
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
  const mirrorText = integer(headerValue(header, "$MIRRTEXT", 70), 70, 0) !== 0;
  const unitCode = integer(headerValue(header, "$INSUNITS", 70), 70, 0);
  const unit = units[unitCode] ?? "mm";
  if (!Object.hasOwn(units, unitCode)) warnings.add(`DXF units (${unitCode}) are unspecified or unsupported. Millimeters were assumed.`);
  if (header.some(([code, name]) => code === 9 && !["$ACADVER", "$DWGCODEPAGE", "$INSUNITS", "$CLAYER", "$MIRRTEXT"].includes(name.trim()))) {
    warnings.add("Additional DXF drawing settings were omitted.");
  }
  const base = createDocument(name, unit);
  const layers = new Map<string, Layer>();
  let nextLayer = 1;
  let nextEntity = 1;
  let table: string | undefined;
  let standardStyleIsBasic = true;
  const tables = new Set<string>();
  const blockRecords = new Map<string, number>();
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
    if (table === "BLOCK_RECORD") {
      const name = rawText(groups, 2);
      if (!name?.trim() || blockRecords.has(blockNameKey(name))) throw new Error("Invalid or duplicate DXF block record name.");
      blockRecords.set(blockNameKey(name), integer(text(groups, 70), 70, 0));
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
  const blockNames = new Map<string, BlockDefinition>();
  const omittedBlocks = new Map<string, string[]>();
  const usedHandles = new Set<string>();
  function readEntity(type: string, groups: Pair[], recordOmission: (reason: string) => void): Entity | undefined {
    const omit = (reason: string): undefined => { recordOmission(reason); return undefined; };
    if (!["LINE", "CIRCLE", "ARC", "ELLIPSE", "LWPOLYLINE", "TEXT", "INSERT", "SPLINE"].includes(type)) return omit(type || "unnamed entity");
    if (integer(text(groups, 67), 67, 0) !== 0 || (text(groups, 410) ?? "Model").toLowerCase() !== "model") { return omit("paper-space entities"); }
    if (groups.some(([code, raw]) => [30, 31, 38, 39, 210, 220, 230].includes(code) &&
        !(type === "SPLINE" && code >= 210) && value(raw, code) !== (code === 230 ? 1 : 0))) {
      return omit(`non-planar ${type} geometry`);
    }
    let importedPolyline: Polyline | undefined;
    if (type === "LWPOLYLINE") {
      try { importedPolyline = polyline(groups); }
      catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
        return omit(`LWPOLYLINE: ${error.message}`);
      }
      if (integer(text(groups, 70), 70, 0) & ~1) warnings.add("Polyline linetype flags were omitted.");
    }

    let importedSpline: Spline | undefined;
    if (type === "SPLINE") {
      try { importedSpline = readSpline(groups); }
      catch (error) {
        if (!(error instanceof Error)) throw error;
        return omit(`SPLINE: ${error.message}`);
      }
      if (integer(text(groups, 73), 73) === 0) warnings.add("Fit-only DXF SPLINE geometry was constructed using CAD Studio’s cubic fit policy.");
    }

    let insertion: Omit<BlockInstance, "id" | "layerId"> | undefined;
    if (type === "INSERT") {
      const name = rawText(groups, 2);
      if (!name?.trim()) throw new Error("DXF INSERT has no block name.");
      if (integer(text(groups, 66), 66, 0) !== 0) return omit(`INSERT "${name}" with attached attributes`);
      if (integer(text(groups, 70), 70, 1) !== 1 || integer(text(groups, 71), 71, 1) !== 1) {
        return omit(`INSERT "${name}" with array rows or columns`);
      }
      const sx = value(text(groups, 41), 41, 1);
      const scale = Math.abs(sx);
      const sy = value(text(groups, 42), 42, 1);
      const sz = value(text(groups, 43), 43, 1);
      if (scale === 0 || scale !== Math.abs(sy) || (sz !== 1 && sz !== scale)) {
        return omit(`INSERT "${name}" with a zero or nonuniform scale`);
      }
      const block = blockNames.get(blockNameKey(name));
      if (!block) return omit(`INSERT "${name}" with an unresolved or unsupported block definition`);
      insertion = { kind: "insert", blockId: block.id, position: coordinate(groups, 10, 20),
        ...signedBasis(value(text(groups, 50), 50, 0), sx, sy), scale };
    }

    let importedText: Extract<Shape, { kind: "text" }> | undefined;
    if (type === "TEXT") {
      const flags = integer(text(groups, 71), 71, 0);
      if (
        !standardStyleIsBasic || (text(groups, 7) ?? "STANDARD").toUpperCase() !== "STANDARD" ||
        ![0, 2, 4, 6].includes(flags) || [72, 73].some(code => integer(text(groups, code), code, 0) !== 0) ||
        value(text(groups, 41), 41, 1) !== 1 || value(text(groups, 51), 51, 0) !== 0
      ) { return omit("TEXT with unsupported style, alignment, width, or mirroring"); }
      const content = rawText(groups, 1);
      if (content === undefined) throw new Error("DXF TEXT has no content (group 1).");
      if (!supportsUtf8 && /[^\x00-\x7F]/.test(content)) { return omit("non-ASCII TEXT without a UTF-8 DXF version"); }
      if (usesDxfTextCodes(content)) { return omit("TEXT with unsupported DXF control sequences"); }
      importedText = {
        kind: "text", position: coordinate(groups, 10, 20), text: content, height: value(text(groups, 40), 40),
        ...signedBasis(value(text(groups, 50), 50, 0), flags & 2 ? -1 : 1, flags & 4 ? -1 : 1), fontId: CAD_TEXT_FONT,
      };
      if (importedText.height <= 0) throw new Error("DXF TEXT height must be positive.");
      try { layoutText(importedText); }
      catch (error) {
        if (!(error instanceof UnsupportedTextError)) throw error;
        return omit("TEXT with unsupported glyphs or content");
      }
    }
    if (integer(text(groups, 60), 60, 0) !== 0) { return omit("invisible entities"); }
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
    const shape = insertion ?? importedText ?? importedPolyline ?? importedSpline ?? (type === "LINE" ? { kind: "line", start: coordinate(groups, 10, 20), end: coordinate(groups, 11, 21) } :
      type === "CIRCLE" ? { kind: "circle", center: coordinate(groups, 10, 20), radius: value(text(groups, 40), 40) } :
      type === "ARC" ? arcFromAngles(coordinate(groups, 10, 20), value(text(groups, 40), 40), value(text(groups, 50), 50), value(text(groups, 51), 51)) :
      readEllipse(groups));
    if (importedText) warnings.add("DXF text was rendered with the bundled Noto Sans font. Source font metrics may differ.");
    return { ...shape, id, layerId: layer.id };
  }

  type DefinitionDraft = {
    name: string;
    basePoint: Point;
    layout: boolean;
    records: { type: string; groups: Pair[] }[];
    members: Entity[];
    omitted: Set<string>;
  };
  let current: DefinitionDraft | undefined;
  const drafts = new Map<string, DefinitionDraft>();
  const seenBlocks = new Set<string>();
  for (const { type, groups } of records(sets.get("BLOCKS") ?? [])) {
    if (type === "BLOCK") {
      if (current) throw new Error(`Unclosed DXF block "${current.name}".`);
      const name = rawText(groups, 2);
      if (!name?.trim()) throw new Error("DXF block has no name.");
      const key = blockNameKey(name);
      if (seenBlocks.has(key)) throw new Error(`Duplicate DXF block "${name}".`);
      seenBlocks.add(key);
      const layout = /^\*(model_space|paper_space\d*)$/i.test(name);
      const flags = integer(text(groups, 70), 70, 0);
      const basePoint = {
        x: value(text(groups, 10), 10, 0),
        y: value(text(groups, 20), 20, 0),
      };
      const omitted = new Set<string>();
      if (name.trim() !== name) omitted.add("leading or trailing whitespace in the name");
      if (flags !== 0 || (!layout && name.startsWith("*")) || text(groups, 1)) omitted.add("special block flags, anonymous names or external references");
      if (value(text(groups, 30), 30, 0) !== 0) omitted.add("a non-planar base point");
      current = { name, layout, basePoint, records: [], members: [], omitted };
      continue;
    }
    if (!current) throw new Error(`DXF ${type} appears outside a block definition.`);
    if (type === "ENDBLK") {
      if (!current.layout) drafts.set(blockNameKey(current.name), current);
      current = undefined;
      continue;
    }
    if (current.layout) {
      warnings.add("Entities stored inside DXF model-space or paper-space block definitions were omitted.");
      continue;
    }
    current.records.push({ type, groups });
  }
  if (current) throw new Error(`Unclosed DXF block "${current.name}".`);

  // Register every definition name before parsing members, including forward references.
  for (const [key, draft] of drafts) {
    blockNames.set(key, { id: `dxf-block-${blockNames.size + 1}`, name: draft.name, basePoint: draft.basePoint, entities: draft.members });
  }
  const referenceCounts = new Map<string, number>();
  const countReference = (type: string, groups: Pair[]) => {
    const name = type === "INSERT" ? rawText(groups, 2) : undefined;
    if (name === undefined) return;
    const target = blockNameKey(name);
    referenceCounts.set(target, (referenceCounts.get(target) ?? 0) + 1);
  };
  for (const [key, draft] of drafts) {
    const definition = blockNames.get(key)!;
    for (const { type, groups } of draft.records) {
      countReference(type, groups);
      if (draft.omitted.size) continue;
      const member = readEntity(type, groups, reason => draft.omitted.add(reason));
      if (member) draft.members.push(member);
    }
    if (!draft.members.length && !draft.omitted.size) draft.omitted.add("no supported members");
    if (draft.omitted.size) omittedBlocks.set(definition.id, [...draft.omitted]);
    else {
      if ((blockRecords.get(key) ?? 0) !== 0) warnings.add(`Separate insertion units for block "${draft.name}" were omitted. Drawing units were used without conversion.`);
      if (blockRecords.size && !blockRecords.has(key)) warnings.add(`Block "${draft.name}" had no DXF block record. Its definition was retained.`);
    }
  }
  const omissions = propagateBlockOmissions([...blockNames.values()], omittedBlocks);
  const excluded = [...blockNames].filter(([, definition]) => omissions.has(definition.id));
  for (const [key] of excluded) blockNames.delete(key);

  const entities: Entity[] = [];
  for (const { type, groups } of records(body)) {
    countReference(type, groups);
    const item = readEntity(type, groups, skip);
    if (item) entities.push(item);
  }
  for (const [key, definition] of excluded) {
    const inserts = referenceCounts.get(key) ?? 0;
    const reasons = omissions.get(definition.id)!;
    warnings.add(`Block "${definition.name}" and ${inserts} dependent insert${inserts === 1 ? "" : "s"} were omitted because the definition contains ${reasons.join(", ")}.`);
  }
  if ((sets.get("OBJECTS")?.length ?? 0) > 0 || (sets.get("CLASSES")?.length ?? 0) > 0) warnings.add("DXF object and class metadata was omitted.");
  for (const section of sets.keys()) {
    if (!["HEADER", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS", "CLASSES"].includes(section)) warnings.add(`DXF ${section} section was omitted.`);
  }
  if (skipped.size) warnings.add(`Skipped ${Array.from(skipped, ([reason, count]) => `${count} × ${reason}`).join(", ")}.`);
  const active = headerValue(header, "$CLAYER", 8);
  const activeLayerId = active === undefined ? base.activeLayerId : layers.get(active.toLowerCase())?.id;
  if (!activeLayerId) warnings.add("The DXF current layer is missing. Layer 0 was selected.");
  return { document: validateDocument({ ...base, mirrorText, activeLayerId: activeLayerId ?? base.activeLayerId, layers: [...layers.values()], blocks: [...blockNames.values()], entities }), warnings: [...warnings] };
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
  type ExchangePrimitive = Exclude<PrimitiveEntity, { kind: "dimension" }>;
  type ExchangeEntity = ExchangePrimitive | BlockInstance;
  const splineData = new WeakMap<Spline, ReturnType<typeof expandPeriodicSpline>>();
  const primitiveOmission = (item: PrimitiveEntity): string | undefined => {
    if (item.kind === "dimension") return "dimension annotations";
    if (item.kind === "spline") {
      try { splineData.set(item, expandPeriodicSpline(item)); }
      catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
        return "a periodic spline whose extension knots cannot be preserved in interoperable DXF";
      }
    }
    if (item.kind === "text" && (usesDxfTextCodes(item.text) || encoder.encode(item.text).length > 255)) {
      return "text exceeding 255 UTF-8 bytes or containing DXF text control syntax";
    }
  };
  const referenceCounts = new Map<string, number>();
  for (const group of [document.entities, ...document.blocks.map(block => block.entities)]) {
    for (const item of group) if (item.kind === "insert") {
      referenceCounts.set(item.blockId, (referenceCounts.get(item.blockId) ?? 0) + 1);
    }
  }
  const unsupported = new Map<string, string[]>();
  for (const block of document.blocks) {
    if (block.name.trim() !== block.name || /[<>/\\":;?*|=,`\x00-\x1f]/.test(block.name) || encoder.encode(block.name).length > 255) {
      unsupported.set(block.id, ["its name is not supported in DXF. Use native Save to retain them"]);
      continue;
    }
    const reasons = new Set(block.entities.flatMap(member => member.kind === "insert" ? [] : primitiveOmission(member) ?? []));
    if (reasons.size) unsupported.set(block.id, [`DXF export does not support its ${[...reasons].join(" and ")}`]);
  }
  const omissions = propagateBlockOmissions(document.blocks, unsupported);
  const blocks = document.blocks.flatMap(block => {
    const reasons = omissions.get(block.id);
    if (!reasons) return [{ ...block, entities: block.entities as readonly ExchangeEntity[] }];
    const count = referenceCounts.get(block.id) ?? 0;
    const reason = reasons[0].startsWith("a nested reference") ? `it contains ${reasons[0]}` : reasons[0];
    warnings.add(`Block "${block.name}" and ${count} dependent insert${count === 1 ? "" : "s"} were omitted because ${reason}.`);
    return [];
  });
  if (blocks.length > 32765) throw new Error("DXF supports at most 32765 named blocks in this export.");
  const blockNames = new Map(blocks.map(block => [block.id, block.name]));
  let omittedDimensions = 0;
  const entities = document.entities.filter((item): item is ExchangeEntity => {
    if (item.kind === "insert") return blockNames.has(item.blockId);
    const reason = primitiveOmission(item);
    if (!reason) return true;
    if (item.kind === "dimension") omittedDimensions++;
    else if (item.kind === "spline") warnings.add("A periodic spline was omitted because its extension knots cannot be preserved in interoperable DXF. Native save retains it.");
    else warnings.add("Some text was omitted because it exceeded 255 UTF-8 bytes or contained DXF text control syntax.");
    return false;
  });
  if (omittedDimensions) warnings.add(`DXF export omitted ${omittedDimensions} dimension ${omittedDimensions === 1 ? "annotation" : "annotations"}. Native, SVG and PDF retain them.`);
  const solids = document.solids.length;
  if (solids) warnings.add(`DXF export omitted ${solids} stored ${solids === 1 ? "solid" : "solids"}. This export writes planar geometry only. Native save retains ${solids === 1 ? "it" : "them"}.`);
  const hasText = entities.some(item => item.kind === "text") || blocks.some(block => block.entities.some(item => item.kind === "text"));
  if (hasText) warnings.add("DXF text uses the receiver’s Standard font. Appearance can differ from Noto Sans.");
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
  const exchangeBlocks = [
    { name: "*Model_Space", reference: modelRecordHandle, basePoint: { x: 0, y: 0 }, entities: [] },
    { name: "*Paper_Space", reference: paperRecordHandle, basePoint: { x: 0, y: 0 }, entities: [] },
    ...blocks.map(block => ({ ...block, reference: handle() })),
  ];
  start("HEADER");
  add(9, "$ACADVER", 1, "AC1021", 9, "$INSUNITS", 70, unit!, 9, "$CLAYER", 8, active.name, 9, "$MIRRTEXT", 70, document.mirrorText ? 1 : 0);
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
  add(0, "ENDTAB", 0, "TABLE", 2, "BLOCK_RECORD", 5, blockTableHandle, 100, "AcDbSymbolTable", 70, exchangeBlocks.length);
  for (const { name, reference } of exchangeBlocks) {
    add(0, "BLOCK_RECORD", 5, reference, 330, blockTableHandle, 100, "AcDbSymbolTableRecord", 100, "AcDbBlockTableRecord", 2, name, 70, 0, 280, 1, 281, 0);
  }
  add(0, "ENDTAB");
  end();

  function writeEntity(item: ExchangeEntity, owner: string) {
    const type = item.kind === "polyline" ? "LWPOLYLINE" : item.kind.toUpperCase();
    add(0, type, 5, handle(), 330, owner, 100, "AcDbEntity", 8, layerNames.get(item.layerId)!);
    if (item.kind === "line") {
      add(100, "AcDbLine"); coords(item.start); add(30, 0); coords(item.end, 1); add(31, 0);
    } else if (item.kind === "circle" || item.kind === "arc") {
      add(100, "AcDbCircle"); coords(item.center); add(30, 0, 40, item.radius);
      if (item.kind === "arc") add(100, "AcDbArc", 50, item.startAngle, 51, arcEndAngle(item));
    } else if (item.kind === "ellipse") {
      add(100, "AcDbEllipse"); coords(item.center); add(30, 0); coords(item.majorAxis, 1);
      add(31, 0, 40, item.ratio, 41, item.startParameter, 42,
        isFullEllipse(item) ? fullTurn : ellipseEndParameter(item));
    } else if (item.kind === "spline") {
      const { knots, weights, controlPoints } = splineData.get(item)!;
      const fit = item.exchange;
      if (item.fit && (item.fit.kinks?.length || item.fit.seamTangent || item.fit.sites)) {
        warnings.add("DXF retains spline control geometry but omits native fit kink, closure tangent or parameter-site editing facts. Native save retains them.");
      }
      const fitPoints = item.fit?.points ?? fit?.fitPoints ?? [];
      const startTangent = item.fit?.startTangent ?? fit?.startTangent;
      const endTangent = item.fit?.endTangent ?? fit?.endTangent;
      const rational = weights.some(weight => weight !== 1);
      const flags = (item.form === "open" ? 0 : item.form === "closed" ? 1 : 3) | (rational ? 4 : 0) | 8;
      add(100, "AcDbSpline", 210, 0, 220, 0, 230, fit?.normalZ ?? 1, 70, flags, 71, item.degree, 72, knots.length,
        73, controlPoints.length, 74, fitPoints.length);
      const fitTolerance = item.fit?.tolerance ?? fit?.fitTolerance;
      if (fit?.knotTolerance !== undefined) add(42, fit.knotTolerance);
      if (fit?.controlTolerance !== undefined) add(43, fit.controlTolerance);
      if (fitTolerance !== undefined) add(44, fitTolerance);
      if (startTangent) add(12, startTangent.x, 22, startTangent.y, 32, 0);
      if (endTangent) add(13, endTangent.x, 23, endTangent.y, 33, 0);
      for (const knot of knots) add(40, knot);
      if (rational) for (const weight of weights) add(41, weight);
      for (const point of controlPoints) { coords(point); add(30, 0); }
      for (const point of fitPoints) { coords(point, 1); add(31, 0); }
    } else if (item.kind === "text") {
      add(100, "AcDbText"); coords(item.position);
      add(30, 0, 40, item.height, 1, item.text, 50, item.rotation, 7, "STANDARD", 71, item.handedness === -1 ? 4 : 0, 100, "AcDbText", 73, 0);
    } else if (item.kind === "insert") {
      add(100, "AcDbBlockReference", 2, blockNames.get(item.blockId)!);
      coords(item.position);
      add(30, 0, 41, item.scale, 42, item.handedness * item.scale, 43, item.scale, 50, item.rotation);
    } else {
      add(100, "AcDbPolyline", 90, item.vertices.length, 70, item.closed ? 1 : 0);
      for (const vertex of item.vertices) {
        coords(vertex.point);
        if (vertex.width) add(40, vertex.width.start, 41, vertex.width.end);
        if (vertex.bulge !== 0) add(42, vertex.bulge);
      }
    }
  }

  start("BLOCKS");
  for (const { name, reference, basePoint, entities: members } of exchangeBlocks) {
    add(0, "BLOCK", 5, handle(), 330, reference, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockBegin", 2, name, 70, 0);
    coords(basePoint);
    add(30, 0, 3, name, 1, "");
    for (const member of members) writeEntity(member, reference);
    add(0, "ENDBLK", 5, handle(), 330, reference, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockEnd");
  }
  end();
  start("ENTITIES");
  for (const item of entities) writeEntity(item, modelRecordHandle);
  end();
  add(0, "EOF");
  warnings.add("Native document name and entity IDs are not retained in DXF.");
  return { source: `${output.join("\n")}\n`, warnings: [...warnings] };
}
