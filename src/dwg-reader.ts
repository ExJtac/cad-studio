import { propagateBlockOmissions } from "./block-graph.ts";
import { blockNameKey } from "./blocks.ts";
import { createDocument, serializeDocument, validateDocument, validateExchangeEntity, type BlockDefinition, type CadDocument, type Entity, type Layer, type Point, type Unit } from "./cad.ts";
import { drawingFileLimit, dwgPlanningLimit, type DwgImportReport, type DwgOutcome, type DwgReportRow, type DwgScope } from "./dwg-report.ts";
import { ellipseParameterDifference, normalizeEllipseParameter, fullTurn } from "./ellipse.ts";
import { arcFromAngles } from "./geometry.ts";
import { signedBasis } from "./orientation.ts";
import { CAD_TEXT_FONT } from "./typography.ts";
import { usesDxfTextCodes, indexedLayerColors, drawingUnitCodes } from "./exchange-facts.ts";

export interface DwgApi {
  dwg_get_num_objects(dwg: number): number;
  dwg_get_object(dwg: number, index: number): number;
  dwg_object_get_dxfname(object: number): string;
  dwg_object_get_supertype(object: number): number;
  dwg_obj_get_handle_value(object: number): bigint;
  dwg_object_to_entity(object: number): number;
  dwg_object_to_entity_tio(object: number): number;
  dwg_object_to_object_tio(object: number): number;
  dwg_object_entity_get_ownerhandle(entity: number): number;
  dwg_ref_get_handle_absolute_ref(reference: number): bigint;
  dwg_ref_get_object_name(reference: number): string;
  dwg_entity_owner(tio: number): number;
  dwg_obj_generic_to_object(tio: number): number;
  dwg_dynapi_entity_data(tio: number, name: string): unknown;
  dwg_dynapi_common_data(tio: number, name: string): unknown;
  dwg_dynapi_header_data(dwg: number, name: string): unknown;
  dwg_entity_block_header_get_block(tio: number): unknown;
  dwg_entity_text_get_style_name(tio: number): unknown;
  dwg_ptr_to_point2d_array(pointer: number, count: number): unknown[];
  dwg_ptr_to_double_array(pointer: number, count: number): unknown[];
  dwg_object_entity_get_invisible(entity: number): number;
  dwg_object_entity_get_line_weight(entity: number): number;
  dwg_object_entity_get_ltype_scale(entity: number): number;
  dwg_object_entity_get_color_object(entity: number): unknown;
}
type ReportHeader = Omit<DwgImportReport, "objectCount" | "rows" | "settings">;
type DraftRow = Omit<DwgReportRow, "scope" | "outcome" | "importedId" | "reasons"> & {
  scope: DwgScope; outcome: DwgOutcome; importedId?: string; reasons: string[];
};
type Raw = { tio: number; entity: number; isEntity: boolean; row: DraftRow };
class UnsupportedDwgFact extends Error {}

class PlanningBudget {
  #value = 0;
  take(value: number) {
    this.#value += value;
    if (!Number.isSafeInteger(this.#value) || this.#value > dwgPlanningLimit) {
      throw new Error("DWG import exceeds the 64 MiB weighted adapter planning budget. Export a smaller drawing or subset.");
    }
  }
  text(value: unknown) {
    if (typeof value !== "string" || !value.length) throw new UnsupportedDwgFact("Required source text is missing.");
    this.take(value.length * 4);
    return value;
  }
}

const register = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
function finite(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new UnsupportedDwgFact("Invalid or missing numeric geometry.");
  return value;
}
function count(value: unknown): number {
  const n = finite(value);
  if (!Number.isSafeInteger(n) || n < 0) throw new UnsupportedDwgFact("Invalid source item count.");
  return n;
}
function zero(value: unknown, detail: string) {
  if (finite(value) !== 0) throw new UnsupportedDwgFact(detail);
}
const truth = (value: unknown) => value === true || value === 1;
function flag(value: unknown, field: string): boolean {
  if (value !== true && value !== false && value !== 0 && value !== 1) {
    throw new UnsupportedDwgFact(`Source ${field} flag is missing or unsupported.`);
  }
  return truth(value);
}
function xy(value: unknown, planar3d = true): Point {
  const pair = register(value);
  if (planar3d) zero(pair.z, "Nonplanar geometry.");
  return {x: finite(pair.x), y: finite(pair.y)};
}
function normal(value: unknown) {
  const axis = register(value);
  if (finite(axis.x) !== 0 || finite(axis.y) !== 0 || !(finite(axis.z) > 0)) {
    throw new UnsupportedDwgFact("Nondefault extrusion or object coordinate system.");
  }
}
const degrees = (value: unknown) => finite(value) * 180 / Math.PI;
const hex = (value: bigint) => typeof value === "bigint" && value > 0n ? value.toString(16).toUpperCase() : undefined;
const omitted = (row: DraftRow, reason: string, unknown = false) => {
  row.outcome = unknown ? "unresolved" : "omitted";
  row.reasons.push(reason);
};
const imported = (row: DraftRow, id: string) => { row.outcome = "imported"; row.importedId = id; };
const allowed = new Set(["LINE", "CIRCLE", "ARC", "ELLIPSE", "LWPOLYLINE", "TEXT", "INSERT"]);
const structure = new Set(["BLOCK", "ENDBLK", "SEQEND"]);
const creation = (field: (name: string) => unknown, key: string, detail: string) => zero(field(key), detail);
type BlockDraft = { id: string; name: string; basePoint: Point; entities: Entity[]; scope: DwgScope; row: DraftRow };

function measureShape(api: DwgApi, raw: Raw, blockId: string | undefined, layerId: string, budget: PlanningBudget): Entity {
  const f = (name: string) => api.dwg_dynapi_entity_data(raw.tio, name);
  const identity = { id: "dwg-h-" + raw.row.handle, layerId };
  const type = raw.row.type;
  budget.take(1024);
  if (["LINE","ARC","CIRCLE","TEXT"].includes(type)) creation(f, "thickness", "Nonzero entity thickness.");
  if (type !== "LWPOLYLINE") normal(f("extrusion"));
  switch (type) {
    case "LINE": return { ...identity, kind:"line", start:xy(f("start")), end:xy(f("end")) };
    case "CIRCLE": return { ...identity, kind:"circle", center:xy(f("center")), radius:finite(f("radius")) };
    case "ARC": return { ...identity, ...arcFromAngles(xy(f("center")), finite(f("radius")), degrees(f("start_angle")), degrees(f("end_angle"))) };
    case "ELLIPSE": {
      const start = finite(f("start_angle")), end = finite(f("end_angle"));
      const delta = end - start;
      if (Math.abs(delta) > fullTurn) throw new UnsupportedDwgFact("Ellipse parameter interval exceeds one turn.");
      const full = delta === fullTurn;
      return { ...identity, kind:"ellipse", center:xy(f("center")), majorAxis:xy(f("sm_axis")), ratio:finite(f("axis_ratio")),
        startParameter:full ? 0 : normalizeEllipseParameter(start), sweepParameter:full ? fullTurn : ellipseParameterDifference(end, start) };
    }
    case "LWPOLYLINE": {
      const flags = count(f("flag"));
      if (flags & ~1855) throw new UnsupportedDwgFact("Unknown polyline storage flags.");
      if (flags & 2) creation(f, "thickness", "Nonzero polyline thickness.");
      if (flags & 1) normal(f("extrusion"));
      if (flags & 4) creation(f, "const_width", "Nonzero constant polyline width.");
      if (flags & 8) creation(f, "elevation", "Nonzero polyline elevation.");
      const n = count(f("num_points"));
      const bulgeCount = flags & 16 ? count(f("num_bulges")) : 0;
      const widthCount = flags & 32 ? count(f("num_widths")) : 0;
      if (bulgeCount > n || widthCount > n) throw new UnsupportedDwgFact("Unexpected polyline channel counts.");
      budget.take(n * 160 + widthCount * 16);
      const points = api.dwg_ptr_to_point2d_array(finite(f("points")), n);
      const bulges = bulgeCount ? api.dwg_ptr_to_double_array(finite(f("bulges")), bulgeCount) : [];
      const widths = widthCount ? api.dwg_ptr_to_double_array(finite(f("widths")), widthCount * 2) : [];
      if (points.length !== n || bulges.length !== bulgeCount || widths.length !== widthCount * 2) {
        throw new UnsupportedDwgFact("Incomplete polyline channels.");
      }
      if (widths.some(width => finite(width) !== 0)) throw new UnsupportedDwgFact("Nonzero polyline vertex width.");
      if (flags & 256) raw.row.reasons.push("Polyline linetype generation was omitted.");
      if (flags & 1024) raw.row.reasons.push("Polyline vertex identifiers were omitted.");
      return { ...identity, kind:"polyline", vertices:points.map((point, i) => ({point:xy(point, false),bulge:i < bulges.length ? finite(bulges[i]) : 0})),
        closed:Boolean(flags & 512) };
    }
    case "TEXT": {
      const style = api.dwg_entity_text_get_style_name(raw.tio);
      const flags = count(f("generation"));
      if (typeof style !== "string" || style.toLowerCase() !== "standard" || ![0,2,4,6].includes(flags) ||
          f("horiz_alignment") !== 0 || f("vert_alignment") !== 0 || f("oblique_angle") !== 0 || f("width_factor") !== 1) {
        throw new UnsupportedDwgFact("Unsupported text style or baseline layout.");
      }
      creation(f, "elevation", "Nonzero text elevation.");
      const text = budget.text(f("text_value"));
      if (usesDxfTextCodes(text) || /[^\x20-\x7E]/.test(text)) throw new UnsupportedDwgFact("Text code or source encoding outside the verified ASCII subset.");
      raw.row.reasons.push("Source font replaced with Noto Sans.");
      return { ...identity, kind:"text", position:xy(f("ins_pt"), false), height:finite(f("height")), text,
        fontId:CAD_TEXT_FONT, ...signedBasis(degrees(f("rotation")), flags & 2 ? -1 : 1, flags & 4 ? -1 : 1) };
    }
    case "INSERT": {
      if (!blockId) throw new UnsupportedDwgFact("Unresolved block definition reference.");
      const attributes = f("has_attribs");
      if (attributes !== false && attributes !== 0) throw new UnsupportedDwgFact("Attached attributes or unknown attribute state.");
      for (const name of ["num_cols","num_rows"]) {
        const dimension = f(name);
        if (dimension !== undefined && dimension !== 0 && dimension !== 1) throw new UnsupportedDwgFact("Array insert.");
      }
      const v = register(f("scale"));
      const x = finite(v.x), y = finite(v.y), z = finite(v.z), scale = Math.abs(x);
      if (!scale || scale !== Math.abs(y) || (z !== 1 && z !== scale)) throw new UnsupportedDwgFact("Zero, nonuniform or unsupported 3D block scale.");
      return { ...identity, kind:"insert", blockId, position:xy(f("ins_pt")), scale, ...signedBasis(degrees(f("rotation")), x, y) };
    }
    default: throw new UnsupportedDwgFact("Entity type is outside the planar import subset.");
  }
}

export function reconcileDwg(api: DwgApi, pointer: number, entityType: number, header: ReportHeader): CadDocument {
  const budget = new PlanningBudget();
  budget.text(header.sourceName);
  const objectCount = count(api.dwg_get_num_objects(pointer));
  budget.take(objectCount * 128);
  const raw: Raw[] = [];
  const handles = new Map<string, Raw>();
  const objectHandle = (ptr: number) => ptr ? hex(api.dwg_obj_get_handle_value(ptr)) : undefined;
  const referenceHandle = (ref: number) => ref ? hex(api.dwg_ref_get_handle_absolute_ref(ref)) : undefined;
  for (let index=0; index<objectCount; index++) {
    const object = api.dwg_get_object(pointer, index);
    if (!object) throw new Error(`DWG decoder could not resolve raw object index ${index}.`);
    const type = budget.text(api.dwg_object_get_dxfname(object) || "UNKNOWN");
    const handle = objectHandle(object);
    if (handle && handles.has(handle)) throw new Error(`Duplicate decoder-visible DWG handle "${handle}".`);
    const isEntity = api.dwg_object_get_supertype(object) === entityType;
    const entity = isEntity ? api.dwg_object_to_entity(object) : 0;
    const tio = isEntity ? api.dwg_object_to_entity_tio(object) : api.dwg_object_to_object_tio(object);
    const owner = entity && tio ? api.dwg_entity_owner(tio) : 0;
    const explicitOwner = entity ? referenceHandle(api.dwg_object_entity_get_ownerhandle(entity)) : undefined;
    const resolvedOwner = owner ? objectHandle(api.dwg_obj_generic_to_object(owner)) : undefined;
    budget.take(256 + 4 * ((handle?.length ?? 0)+(explicitOwner?.length ?? 0)+(resolvedOwner?.length ?? 0)));
    const row: DraftRow = {index, type, handle, explicitOwner, resolvedOwner, scope:"support", outcome:"structural", reasons:[]};
    const item = {tio,entity,isEntity,row};
    raw.push(item);
    if (handle) handles.set(handle,item);
  }

  const settings = ["Coverage describes decoder-visible source objects at import time.",
    "Source layouts, table styles, dictionaries, application data and other non-geometry settings are outside the editable subset."];
  if (header.readStatus === 4) settings.push("Decoder returned UNHANDLEDCLASS (4). This is a partial import.");
  const sourceUnit = api.dwg_dynapi_header_data(pointer, "INSUNITS");
  const units: Unit = typeof sourceUnit === "number" ? drawingUnitCodes[sourceUnit] ?? "mm" : "mm";
  if (typeof sourceUnit !== "number" || !drawingUnitCodes[sourceUnit]) settings.push("Source insertion units were unspecified or unsupported. Millimeters were assumed.");
  const base = createDocument(header.sourceName.trim().replace(/[\x00-\x1F\x7F]/g, "").replace(/\.dwg$/i, "") || "Imported DWG", units);
  const mirrorText = api.dwg_dynapi_header_data(pointer, "MIRRTEXT");
  if (mirrorText !== 0 && mirrorText !== 1 && mirrorText !== false && mirrorText !== true) settings.push("Unknown MIRRTEXT setting. The default was used.");
  const layerMap = new Map<string, Layer>();
  const layers = new Map<string, Layer>([["0",base.layers[0]]]);
  const blocks = new Map<string, BlockDraft>();
  const blockNames = new Map<string, BlockDraft>();
  const blockOmissions = new Map<string, readonly string[]>();
  for (const {tio,row,isEntity} of raw) {
    if (row.type !== "LAYER" && row.type !== "BLOCK_HEADER") {
      if (!isEntity) omitted(row,"Support metadata is outside the editable subset.");
      continue;
    }
    if (!row.handle) { omitted(row,"Source table record has no usable handle.",true); continue; }
    const f = (name: string) => api.dwg_dynapi_entity_data(tio, name);
    if (row.type === "LAYER") {
      const name = budget.text(f("name"));
      const key = name.toLowerCase();
      if (layerMap.has(row.handle) || (key !== "0" && layers.has(key))) throw new Error("Duplicate DWG layer identity.");
      const color = register(f("color"));
      const rgb = typeof color.rgb === "number" && Number.isSafeInteger(color.rgb) ? color.rgb >>> 0 : undefined;
      const aci = rgb !== undefined && rgb >>> 24 === 0xc3 ? rgb & 255 : color.index;
      const shade = rgb !== undefined && rgb >>> 24 === 0xc2 ? "#" + (rgb & 0xffffff).toString(16).padStart(6,"0") :
        typeof aci === "number" ? indexedLayerColors[aci] : undefined;
      if (!shade) row.reasons.push("Source layer color was unavailable; default color used.");
      if (truth(f("frozen_in_new"))) row.reasons.push("Layer freeze in new viewports was omitted.");
      if (!truth(f("plotflag"))) row.reasons.push("Layer plot visibility was omitted or unavailable.");
      if (f("linewt") !== 29 && f("linewt") !== undefined) row.reasons.push("Layer lineweight was omitted.");
      const ltype = f("ltype");
      if (typeof ltype === "number" && ltype && api.dwg_ref_get_object_name(ltype).toLowerCase() !== "continuous") {
        row.reasons.push("Layer linetype was omitted.");
      }
      let visibility: Pick<Layer,"visible"|"locked">;
      try {
        const off = flag(f("off"),"layer off");
        const frozen = flag(f("frozen"),"layer frozen");
        visibility = {visible:!off && !frozen,locked:flag(f("locked"),"layer locked")};
      } catch (error) {
        if (!(error instanceof UnsupportedDwgFact)) throw error;
        omitted(row,error.message,true);
        continue;
      }
      const layer = {id:key === "0" ? "0" : "dwg-layer-" + row.handle,name,color:shade ?? base.layers[0].color,...visibility};
      budget.take(1024);
      layers.set(key,layer);
      layerMap.set(row.handle,layer);
      imported(row,layer.id);
    } else if (row.type === "BLOCK_HEADER") {
      const name = budget.text(register(api.dwg_entity_block_header_get_block(tio)).name || f("name"));
      const key = blockNameKey(name);
      const scope = key === "*model_space" ? "model" : key.startsWith("*paper_space") ? "paper" : "definition";
      row.scope = scope;
      const previous = blockNames.get(key);
      const id = "dwg-block-" + row.handle;
      const draft: BlockDraft = {id,name,scope,basePoint:{x:0,y:0},entities:[],row};
      blocks.set(row.handle,draft);
      blockNames.set(key,draft);
      if (previous) {
        if (scope === "model") throw new Error("Ambiguous DWG model-space ownership.");
        if (scope === "definition") {
          const reason = ["Duplicate case-insensitive block name."];
          blockOmissions.set(previous.id,reason);
          blockOmissions.set(id,reason);
        }
      }
      if (scope !== "definition") continue;
      budget.take(1024);
      try {
        draft.basePoint = xy(f("base_pt"));
        const external = flag(f("blkisxref"),"block external-reference");
        const overlay = flag(f("xrefoverlaid"),"block external-overlay");
        const anonymous = flag(f("anonymous"),"block anonymous");
        if (external || overlay || anonymous || key.startsWith("*")) {
          throw new UnsupportedDwgFact("External, anonymous or dynamic block definition is outside the import subset.");
        }
        if (f("insert_units")) row.reasons.push("Separate block insertion units were omitted.");
      } catch (error) {
        if (!(error instanceof UnsupportedDwgFact)) throw error;
        blockOmissions.set(id,[error.message]);
      }
    }
  }

  const entities: Entity[] = [];
  const shapeRows = new Map<string, DraftRow>();
  for (const item of raw) {
    const {row,entity,tio} = item;
    if (row.type === "BLOCK_HEADER" || row.type === "LAYER") continue;
    if (!item.isEntity) continue;
    if (structure.has(row.type)) { row.scope = "structure"; continue; }
    const owner = row.resolvedOwner ? blocks.get(row.resolvedOwner) : undefined;
    const explicit = row.explicitOwner ? blocks.get(row.explicitOwner) : undefined;
    row.scope = owner?.scope ?? "unknown";
    if (!row.handle || !owner || (row.explicitOwner && row.explicitOwner !== row.resolvedOwner) || !entity || !tio) {
      omitted(row,"Unresolved or inconsistent drawable source identity/ownership.",true);
      if (owner?.scope === "definition") blockOmissions.set(owner.id,["Unresolved member ownership."]);
      if (explicit?.scope === "definition") blockOmissions.set(explicit.id,["Unresolved member ownership."]);
      continue;
    }
    if (owner.scope === "paper") { omitted(row,"Paper-space entity."); continue; }
    try {
      if (!allowed.has(row.type)) throw new UnsupportedDwgFact("Entity type is outside the planar import subset.");
      if (flag(api.dwg_object_entity_get_invisible(entity),"entity invisibility")) throw new UnsupportedDwgFact("Invisible source entity.");
      const layerRef = api.dwg_dynapi_common_data(tio, "layer");
      const layerHandle = typeof layerRef === "number" ? referenceHandle(layerRef) : undefined;
      const layer = layerHandle ? layerMap.get(layerHandle) : undefined;
      if (!layer) throw new UnsupportedDwgFact("Unresolved source layer.");
      const blockRef = row.type === "INSERT" ? api.dwg_dynapi_entity_data(tio,"block_header") : undefined;
      const resolvedBlock = typeof blockRef === "number" ? referenceHandle(blockRef) : undefined;
      const target = resolvedBlock ? blocks.get(resolvedBlock) : undefined;
      const color = register(api.dwg_object_entity_get_color_object(entity));
      if (color.index !== 256 || color.method === 0xc2) row.reasons.push("Entity color override was omitted.");
      if (color.alpha) row.reasons.push("Entity transparency was omitted.");
      if (api.dwg_object_entity_get_line_weight(entity) !== 29) row.reasons.push("Entity lineweight was omitted.");
      const ltype = api.dwg_dynapi_common_data(tio, "ltype");
      const ltypeFlags = api.dwg_dynapi_common_data(tio, "ltype_flags");
      if ((typeof ltype === "number" && ltype) || (typeof ltypeFlags === "number" && ltypeFlags !== 0) ||
          api.dwg_object_entity_get_ltype_scale(entity) !== 1) row.reasons.push("Entity linetype or scale was omitted.");
      if (api.dwg_dynapi_common_data(tio,"num_eed")) row.reasons.push("Entity extended data was omitted.");
      if (api.dwg_dynapi_common_data(tio,"xdicobjhandle")) row.reasons.push("Entity extension dictionary was omitted.");
      if (api.dwg_dynapi_common_data(tio,"material_flags")) row.reasons.push("Entity material metadata was omitted.");
      if (api.dwg_dynapi_common_data(tio,"plotstyle_flags")) row.reasons.push("Entity plot style metadata was omitted.");
      const shape = measureShape(api,item,target?.scope === "definition" ? target.id : undefined,layer.id,budget);
      let checked: Entity;
      try { checked = validateExchangeEntity(shape); }
      catch (error) { throw new UnsupportedDwgFact(error instanceof Error ? error.message : "Source geometry cannot be represented."); }
      (owner.scope === "model" ? entities : owner.entities).push(checked);
      shapeRows.set(shape.id,row);
    } catch (error) {
      if (!(error instanceof UnsupportedDwgFact)) throw error;
      omitted(row,error.message);
      if (owner.scope === "definition" && !blockOmissions.has(owner.id)) blockOmissions.set(owner.id,["Block has an unsupported member."]);
    }
  }
  const definitions = [...blocks.values()].filter(block => block.scope === "definition");
  for (const block of definitions) {
    if (!block.entities.length && !blockOmissions.has(block.id)) blockOmissions.set(block.id,["Empty block definition."]);
  }
  const omissions = propagateBlockOmissions(definitions,blockOmissions);
  function retained(items: Entity[], ownerReasons?: readonly string[]) {
    return items.filter(item => {
      const row = shapeRows.get(item.id)!;
      const reasons = ownerReasons ?? (item.kind === "insert" ? omissions.get(item.blockId) : undefined);
      if (reasons) { omitted(row,`Dependent block omitted: ${reasons[0]}`); return false; }
      imported(row,item.id);
      return true;
    });
  }
  const finalBlocks: BlockDefinition[] = [];
  for (const block of definitions) {
    const report = omissions.get(block.id);
    const members = retained(block.entities,report);
    if (report) omitted(block.row,report[0]);
    else { imported(block.row,block.id); finalBlocks.push({id:block.id,name:block.name,basePoint:block.basePoint,entities:members}); }
  }
  const activeLayerRef = api.dwg_dynapi_header_data(pointer,"CLAYER");
  const activeLayer = typeof activeLayerRef === "number" ? referenceHandle(activeLayerRef) : undefined;
  const known = activeLayer ? layerMap.get(activeLayer) : undefined;
  if (!known) settings.push("Source active layer was unavailable. Layer 0 was used.");
  const drawing = validateDocument({...base, layers:[...layers.values()], blocks:finalBlocks, entities:retained(entities),
    activeLayerId:known?.id ?? "0", mirrorText:truth(mirrorText),
    dwgImport:{...header,settings,objectCount,rows:raw.map(item => item.row)}});
  if (new TextEncoder().encode(serializeDocument(drawing)).byteLength > drawingFileLimit) {
    throw new Error("Imported drawing and report exceed the 32 MiB native reopen limit. Export a smaller drawing or subset.");
  }
  return drawing;
}
