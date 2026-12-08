import { planPolylineConversion, type PolylineConversionRequest } from "./polyline-conversion.ts";
import { planSplineEdit, type SplineEdit } from "./spline-edit.ts";
import { checkSplineControl, type Spline, type SplineFit, type SplineExchange } from "./spline.ts";
import { checkSplineFit } from "./spline-fit.ts";
import { defaultRadialExtension, type RadialSource } from "./radial-source.ts";
import { validateDwgReport, type DwgImportReport } from "./dwg-report.ts";
import { affectedBlockIds, validateBlockGraph } from "./block-graph.ts";
import { validateEllipse, type Ellipse } from "./ellipse.ts";
import { blockNameKey, explodeBlockMembers, projectedEntities, validateBlockProjection } from "./blocks.ts";
import { transformEntity } from "./transform.ts";
import { breakGeometry } from "./break.ts";
import { joinGeometry, joinMultipleGeometry } from "./join.ts";
import { checkRadialExtent } from "./analytic.ts";
import { arcEndpoints, extentPoints, rectangleShape, samePoint, shapeSnapCandidates, type SnapCandidate } from "./geometry.ts";
import { angleComponents, normalizeAngle } from "./angles.ts";
import { CAD_TEXT_FONT, layoutText, type TextStyle } from "./typography.ts";
import { dimensionLayout, type AngularSource, type DimensionStyle } from "./dimensions.ts";
import { extendGeometry, trimGeometry, type ExtendEndpoint } from "./edge-edits.ts";
import { offsetRequestGeometry, type OffsetGapMode, type OffsetOptions, type OffsetRequest } from "./offset.ts";
import { cornerGeometry, type CornerOperation, type CornerPick } from "./line-corner.ts";
import { polylineCornerGeometry, type PolylineCornerSelection } from "./polyline-corner.ts";
import type { Handedness } from "./orientation.ts";
import { reflectionFrame } from "./reflection.ts";
import { normalizePolylineWidth, polylineWidthInk, requireWidthlessPolyline } from "./polyline-width.ts";
import { canonicalPolylineArc, CanonicalPolylineArcError, polylineSegments, straightPolyline, type Polyline, type PolylineVertex } from "./polyline.ts";
import { planRevolve } from "./revolve.ts";

export type Point = Readonly<{ x: number; y: number }>;
export const unitMillimetres = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8 } as const;
export type Unit = keyof typeof unitMillimetres;
export type Layer = Readonly<{ id: string; name: string; color: string; visible: boolean; locked: boolean }>;
export type Shape =
  | Readonly<{ kind: "line"; start: Point; end: Point }>
  | Polyline
  | Ellipse
  | Spline
  | Readonly<{ kind: "circle"; center: Point; radius: number }>
  | Readonly<{ kind: "arc"; center: Point; radius: number; startAngle: number; sweepAngle: number }>
  | (Readonly<{ kind: "text" }> & TextStyle)
  | (Readonly<{ kind: "dimension" }> & DimensionStyle);
export type EntityIdentity = Readonly<{ id: string; layerId: string }>;
export type PrimitiveEntity = Shape & EntityIdentity;
export type InsertShape = Readonly<{ kind: "insert"; blockId: string; position: Point; rotation: number; scale: number; handedness: Handedness }>;
export type BlockInstance = InsertShape & EntityIdentity;
export type Entity = PrimitiveEntity | BlockInstance;
export type BlockDefinition = Readonly<{ id: string; name: string; basePoint: Point; entities: readonly Entity[] }>;
/** The closed planar outline a solid was swept from, copied out of the drawing when the solid was made. */
export type SolidProfile =
  | Readonly<{ kind: "circle"; center: Point; radius: number }>
  | Readonly<{ kind: "polyline"; closed: true; vertices: readonly Readonly<{ point: Point; bulge: number }>[] }>;
/**
 * A stored solid. The document keeps the definition, not the boundary representation: the solid
 * kernel rebuilds the shape from it, and volume, area and mesh are derived and never saved. The
 * profile is the solid's own copy, so later edits to the drawing entity do not change the solid.
 */
export type SolidFeature = Readonly<{
  kind: "revolve"; id: string; layerId: string;
  profile: SolidProfile; axisStart: Point; axisEnd: Point; angleDegrees: number;
}>;
const currentDocumentVersion = 20;

type DocumentVersion = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | typeof currentDocumentVersion;
export type CadDocument = Readonly<{
  format: "cad-studio";
  version: typeof currentDocumentVersion;
  dwgImport?: DwgImportReport;
  mirrorText: boolean;
  name: string;
  units: Unit;
  activeLayerId: string;
  layers: readonly Layer[];
  blocks: readonly BlockDefinition[];
  entities: readonly Entity[];
  solids: readonly SolidFeature[];
}>;

type CornerCommandFacts = Readonly<{
  firstId: string; secondId: string;
  firstPick: CornerPick; secondPick: CornerPick;
  trim?: boolean; joinId?: string;
}>;

export type CadCommand =
  | { type: "add"; entity: Entity }
  | { type: "add-many"; entities: readonly Entity[] }
  | { type: "delete"; ids: readonly string[] }
  | { type: "add-solid"; solid: SolidFeature }
  | { type: "delete-solid"; ids: readonly string[] }
  | { type: "move"; ids: readonly string[]; delta: Point }
  | { type: "copy"; copies: readonly { id: string; newId: string }[]; delta: Point }
  | { type: "mirror"; copies: readonly { id: string; newId?: string }[]; axisStart: Point; axisEnd: Point; erase?: boolean }
  | { type: "rotate"; ids: readonly string[]; base: Point; angle: number }
  | { type: "scale"; ids: readonly string[]; base: Point; factor: number }
  | { type: "edit-geometry"; id: string; geometry: Shape | InsertShape }
  | { type: "define-block"; blockId: string; name: string; basePoint: Point; sourceIds: readonly string[]; instanceId?: string }
  | { type: "redefine-block"; blockId: string; basePoint: Point; sourceIds: readonly string[] }
  | { type: "trim"; targetId: string; boundaryIds: readonly string[]; pick: Point; splitId?: string }
  | { type: "extend"; targetId: string; boundaryIds: readonly string[]; endpoint: ExtendEndpoint }
  | ({ type: "offset"; targetId: string; newIds: readonly string[] } &
      ({ distance: number; side: Point; gapMode?: OffsetGapMode } | { request: OffsetRequest; options?: OffsetOptions }))
  | ({ type: "fillet"; radius: number } & CornerCommandFacts)
  | ({ type: "chamfer"; firstDistance: number; secondDistance: number } & CornerCommandFacts)
  | { type: "put-layer"; layer: Layer }
  | { type: "activate-layer"; id: string }
  | { type: "set-units"; units: Unit }
  | { type: "set-mirrtext"; enabled: boolean }
  | { type: "rename"; name: string };

export function createDocument(name = "Untitled drawing", units: Unit = "mm"): CadDocument {
  return validateDocument({
    format: "cad-studio", version: currentDocumentVersion, mirrorText: false, name, units, activeLayerId: "0",
    layers: [{ id: "0", name: "0", color: "#b5d9e8", visible: true, locked: false }],
    blocks: [], entities: [], solids: [],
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
  return value === 0 ? 0 : value;
}

function handedness(value: unknown, version: DocumentVersion): Handedness {
  if (version < 8) return 1;
  if (value !== 1 && value !== -1) throw new Error("Handedness must be +1 or -1.");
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

function radialGeometry(data: Record<string, unknown>) {
  const radius = number(data.radius, "radius");
  const center = point(data.center);
  if (radius <= 0) throw new Error("Radius must be positive.");
  checkRadialExtent(center, radius);
  return { center, radius };
}

const trustedPrimitives = new WeakSet<object>();

function primitiveEntity(value: unknown, version: DocumentVersion): PrimitiveEntity {
  if (version === currentDocumentVersion && value !== null && typeof value === "object" && trustedPrimitives.has(value)) {
    return value as PrimitiveEntity;
  }
  const entity = parsePrimitiveEntity(value, version);
  trustedPrimitives.add(entity);
  return entity;
}

function radialSource(value: unknown): RadialSource {
  const data = record(value, "radial dimension source");
  const kind = data.kind;
  if (kind === "polyline-arc") {
    fields(data, ["kind","start","end","bulge"], "radial polyline arc source");
    return Object.freeze({kind,start:point(data.start),end:point(data.end),bulge:number(data.bulge,"radial source bulge")});
  }
  if (kind !== "arc" && kind !== "circle") throw new Error("Unsupported radial dimension source.");
  const common = ["kind","center","radius"];
  const radial = {center:point(data.center),radius:number(data.radius,"dimension radius")};
  if (kind === "circle") {
    fields(data,common,"radial circle source");
    return Object.freeze({kind,...radial});
  }
  fields(data,[...common,"startAngle","signedSweepAngle"],"radial arc source");
  return Object.freeze({kind,...radial,startAngle:number(data.startAngle,"radial source start angle"),
    signedSweepAngle:number(data.signedSweepAngle,"radial source signed sweep")});
}

function radialExtension(value: unknown) {
  const extension = record(value,"radial arc extension");
  fields(extension,["enabled","gap"],"radial arc extension");
  return Object.freeze({enabled:boolean(extension.enabled,"radial arc extension enabled"),gap:number(extension.gap,"radial arc extension gap")});
}

function angularSource(value: unknown, version: DocumentVersion): AngularSource {
  const data = record(value,"angular dimension source");
  if (data.kind === "points") {
    fields(data,["kind","vertex","first","second"],"angular point source");
    return Object.freeze({kind:data.kind,vertex:point(data.vertex),first:point(data.first),second:point(data.second)});
  }
  if (data.kind === "circle-angle") {
    if (version < 13) throw new Error("Circle-picked angular dimensions require CAD Studio document version 13.");
    fields(data,["kind","center","radius","firstAngle","second"],"angular circle source");
    return Object.freeze({kind:data.kind,center:point(data.center),radius:number(data.radius,"source circle radius"),
      firstAngle:number(data.firstAngle,"source circle rim angle"),second:point(data.second)});
  }
  if (data.kind === "line-pair") {
    if (version < 13) throw new Error("Two-line angular dimensions require CAD Studio document version 13.");
    fields(data,["kind","first","second"],"angular line-pair source");
    const segment = (value: unknown) => {
      const data = record(value,"angular line source segment");
      fields(data,["start","end"],"angular line source segment");
      return Object.freeze({start:point(data.start),end:point(data.end)});
    };
    return Object.freeze({kind:data.kind,first:segment(data.first),second:segment(data.second)});
  }
  if (data.kind !== "arc" && data.kind !== "polyline-arc") throw new Error("Angular dimension source needs three points, a curved arc, a circle pick or two straight segments.");
  return radialSource(value) as AngularSource;
}

function parsePrimitiveEntity(value: unknown, version: DocumentVersion): PrimitiveEntity {
  const data = record(value, "entity");
  const identity = { id: nonempty(data.id, "entity ID"), layerId: nonempty(data.layerId, "entity layer ID") };
  const common = ["id", "layerId", "kind"];
  switch (data.kind) {
    case "line":
    case "rectangle": {
      if (data.kind === "rectangle" && version !== 1) throw new Error("Rectangles must be stored as closed polylines.");
      fields(data, [...common, "start", "end"], data.kind);
      const start = point(data.start);
      const end = point(data.end);
      if (samePoint(start, end)) throw new Error(`Degenerate ${data.kind}.`);
      if (!Number.isFinite(end.x - start.x) || !Number.isFinite(end.y - start.y)) throw new Error("Entity extent exceeds the numeric range.");
      if (data.kind === "line") return Object.freeze({ ...identity, kind: "line", start, end });
      const rectangle = rectangleShape(start, end);
      return Object.freeze({
        ...identity, ...rectangle,
        vertices: Object.freeze(rectangle.vertices.map(vertex => Object.freeze({ point: point(vertex.point), bulge: vertex.bulge }))),
      });
    }
    case "circle": {
      fields(data, [...common, "center", "radius"], "circle");
      return Object.freeze({ ...identity, kind: "circle", ...radialGeometry(data) });
    }
    case "arc": {
      if (version === 1) throw new Error("Arcs require CAD Studio document version 2 or later.");
      fields(data, [...common, "center", "radius", "startAngle", "sweepAngle"], "arc");
      const startAngle = number(data.startAngle, "arc start angle");
      const sweepAngle = number(data.sweepAngle, "arc sweep angle");
      if (startAngle < 0 || startAngle >= 360) throw new Error("Arc start angle must be in [0°, 360°).");
      if (sweepAngle <= 0 || sweepAngle >= 360) throw new Error("Arc sweep must be greater than 0° and less than 360°. Use Circle for a full turn.");
      const arc = { ...identity, kind: "arc" as const, ...radialGeometry(data), startAngle, sweepAngle };
      const [start, end] = arcEndpoints(arc);
      if (samePoint(start, end)) throw new Error("Arc ends coincide at the available coordinate precision.");
      return Object.freeze(arc);
    }
    case "spline": {
      if (version < 18) throw new Error("Splines require CAD Studio document version 18.");
      if (data.form !== "open" && data.form !== "closed" && data.form !== "periodic") throw new Error("Invalid spline form.");
      if (!Array.isArray(data.controlPoints) || !Array.isArray(data.knots) || !Array.isArray(data.weights)) {
        throw new Error("A spline needs control points, knots and weights.");
      }
      let fit: SplineFit | undefined;
      if (data.fit !== undefined) {
        const input = record(data.fit, "spline fit");
        if (!Array.isArray(input.points) ||
            (input.parameterization !== "chord" && input.parameterization !== "centripetal" && input.parameterization !== "uniform")) {
          throw new Error("A spline fit needs points and a supported parameterization.");
        }
        fields(input, ["points", "parameterization", "tolerance", "startTangent", "endTangent",
          ...(version >= 19 ? ["seamTangent", "kinks", "sites"] : [])], "spline fit");
        const numericArray = (raw: unknown, name: string) => {
          if (!Array.isArray(raw)) throw new Error(`Invalid ${name}.`);
          return Object.freeze(raw.map(value => number(value, name)));
        };
        fit = Object.freeze({
          points: Object.freeze(input.points.map(point)), parameterization: input.parameterization,
          tolerance: number(input.tolerance, "spline fit tolerance"),
          ...(input.startTangent === undefined ? {} : { startTangent: point(input.startTangent) }),
          ...(input.endTangent === undefined ? {} : { endTangent: point(input.endTangent) }),
          ...(input.seamTangent === undefined ? {} : { seamTangent: point(input.seamTangent) }),
          ...(input.kinks === undefined ? {} : { kinks: numericArray(input.kinks, "fit kink indexes") }),
          ...(input.sites === undefined ? {} : { sites: numericArray(input.sites, "fit parameter sites") }),
        });
      }
      let exchange: SplineExchange | undefined;
      if (data.exchange !== undefined) {
        const input = record(data.exchange, "spline exchange facts");
        if (!Array.isArray(input.fitPoints)) throw new Error("Invalid spline exchange fit points.");
        if (input.normalZ !== undefined && input.normalZ !== -1 && input.normalZ !== 1) throw new Error("Invalid planar spline normal.");
        const tolerance = (raw: unknown, name: string) => {
          const parsed = number(raw, name);
          if (parsed < 0) throw new Error(`${name} cannot be negative.`);
          return parsed;
        };
        exchange = Object.freeze({
          fitPoints: Object.freeze(input.fitPoints.map(point)),
          ...(input.normalZ === undefined ? {} : { normalZ: input.normalZ }),
          ...(input.fitTolerance === undefined ? {} : { fitTolerance: tolerance(input.fitTolerance, "spline fit tolerance") }),
          ...(input.controlTolerance === undefined ? {} : { controlTolerance: tolerance(input.controlTolerance, "spline control tolerance") }),
          ...(input.knotTolerance === undefined ? {} : { knotTolerance: tolerance(input.knotTolerance, "spline knot tolerance") }),
          ...(input.startTangent === undefined ? {} : { startTangent: point(input.startTangent) }),
          ...(input.endTangent === undefined ? {} : { endTangent: point(input.endTangent) }),
        });
      }
      const spline = Object.freeze({
        ...identity, kind: "spline" as const, form: data.form, degree: number(data.degree, "spline degree"),
        controlPoints: Object.freeze(data.controlPoints.map(point)),
        knots: Object.freeze(data.knots.map(knot => number(knot, "spline knot"))),
        weights: Object.freeze(data.weights.map(weight => number(weight, "spline weight"))),
        ...(fit ? { fit } : {}),
        ...(exchange ? { exchange } : {}),
      });
      checkSplineControl(spline);
      checkSplineFit(spline);
      return spline;
    }
    case "ellipse": {
      if (version < 6) throw new Error("Ellipses require CAD Studio document version 6.");
      fields(data, [...common, "center", "majorAxis", "ratio", "startParameter", "sweepParameter"], "ellipse");
      const ellipse = { ...identity, kind: "ellipse" as const, center: point(data.center), majorAxis: point(data.majorAxis),
        ratio: number(data.ratio, "ellipse ratio"), startParameter: number(data.startParameter, "ellipse start parameter"),
        sweepParameter: number(data.sweepParameter, "ellipse sweep parameter") };
      validateEllipse(ellipse);
      return Object.freeze(ellipse);
    }
    case "text": {
      if (version < 3) throw new Error("Text requires CAD Studio document version 3.");
      fields(data, [...common, "position", "text", "height", "rotation", "fontId", ...(version >= 8 ? ["handedness"] : [])], "text");
      if (data.fontId !== CAD_TEXT_FONT) throw new Error("Unsupported text font ID.");
      const height = number(data.height, "text height");
      const rotation = number(data.rotation, "text rotation");
      if (height <= 0) throw new Error("Text height must be positive.");
      if (rotation < 0 || rotation >= 360) throw new Error("Text rotation must be in [0°, 360°).");
      if (typeof data.text !== "string") throw new Error("Invalid text content.");
      const text = Object.freeze({
        ...identity, kind: "text" as const, position: point(data.position), text: data.text,
        height, rotation, fontId: CAD_TEXT_FONT, handedness: handedness(data.handedness, version),
      });
      layoutText(text);
      return text;
    }
    case "dimension": {
      if (version < 3) throw new Error("Dimensions require CAD Studio document version 3.");
      const mode = data.mode;
      if (data.fontId !== CAD_TEXT_FONT) throw new Error("Unsupported dimension font ID.");
      if (mode === "ordinate") {
        if (version < 14) throw new Error("Ordinate dimensions require CAD Studio document version 14.");
        fields(data,[...common,"mode","datum","localFeature","localLeader","axis","textHeight","fontId"],"ordinate dimension");
        const frame = record(data.datum,"ordinate datum");
        fields(frame,["origin","rotation","handedness"],"ordinate datum");
        if (data.axis !== "x" && data.axis !== "y") throw new Error("The ordinate axis must be X or Y.");
        const dimension = Object.freeze({
          ...identity,kind:"dimension" as const,mode,axis:data.axis,
          datum:Object.freeze({origin:point(frame.origin),rotation:number(frame.rotation,"datum rotation"),handedness:handedness(frame.handedness,version)}),
          localFeature:point(data.localFeature),localLeader:point(data.localLeader),
          textHeight:number(data.textHeight,"dimension text height"),fontId:CAD_TEXT_FONT,
        });
        dimensionLayout(dimension);
        return dimension;
      }
      if (mode !== "aligned" && mode !== "linear" && mode !== "radius" && mode !== "diameter" && mode !== "angular" && mode !== "arc-length" && mode !== "jogged-radius") throw new Error("Unsupported dimension mode.");
      if (mode === "jogged-radius") {
        if (version < 16) throw new Error("Jogged radius dimensions require CAD Studio document version 16.");
        fields(data,[...common,"mode","source","aimAngle","aimDistance","localOverride","localJog","jogAngle","jogSide",
          "extension","textHeight","fontId"],"jogged radius dimension");
        const dimension = Object.freeze({
          ...identity,kind:"dimension" as const,mode,source:radialSource(data.source),
          aimAngle:number(data.aimAngle,"aim angle"),aimDistance:number(data.aimDistance,"aim distance"),
          localOverride:point(data.localOverride),localJog:point(data.localJog),jogAngle:number(data.jogAngle,"jog angle"),
          jogSide:handedness(data.jogSide,version),extension:radialExtension(data.extension),
          textHeight:number(data.textHeight,"dimension text height"),fontId:CAD_TEXT_FONT,
        });
        dimensionLayout(dimension);
        return dimension;
      }
      const facts = {
        placement:point(data.placement),textHeight:number(data.textHeight,"dimension text height"),fontId:CAD_TEXT_FONT,
      } as const;
      const shared = [...common,"mode","placement","textHeight","fontId"];
      let shape: DimensionStyle;
      if (mode === "arc-length") {
        if (version < 15) throw new Error("Arc length dimensions require CAD Studio document version 15.");
        fields(data,[...shared,"source","span","symbol"],"arc length dimension");
        const source = radialSource(data.source);
        if (source.kind === "circle") throw new Error("An arc length dimension needs a finite curved source.");
        const span = record(data.span,"arc length span");
        fields(span,["start","end"],"arc length span");
        const symbol = data.symbol;
        if (symbol !== "before" && symbol !== "above" && symbol !== "none") throw new Error("Choose a valid arc length symbol position.");
        shape = {...facts,mode,source,span:Object.freeze({start:number(span.start,"span start"),end:number(span.end,"span end")}),symbol};
      } else if (mode === "angular") {
        if (version < 12) throw new Error("Angular dimensions require CAD Studio document version 12.");
        fields(data,[...shared,"source"],"angular dimension");
        shape = {...facts,mode,source:angularSource(data.source,version)};
      } else if (mode === "radius" || mode === "diameter") {
        if (version < 10) throw new Error("Radial dimensions require CAD Studio document version 10.");
        if (version === 10) {
          fields(data,[...shared,"center","radius"],"dimension");
          shape = {...facts,mode,source:radialSource({kind:"circle",center:data.center,radius:data.radius}),extension:defaultRadialExtension};
        } else {
          fields(data,[...shared,"source","extension"],"dimension");
          shape = {...facts,mode,source:radialSource(data.source),extension:radialExtension(data.extension)};
        }
      } else {
        fields(data,[...shared,"start","end",...(mode === "linear" ? ["angle"] : [])],"dimension");
        const origins = {start:point(data.start),end:point(data.end)};
        if (mode === "linear") {
          const angle = number(data.angle,"dimension axis angle");
          if (angle < 0 || angle >= 180) throw new Error("Dimension axis angle must be in [0°, 180°).");
          shape = {...facts,...origins,mode,angle};
        } else shape = {...facts,...origins,mode};
      }
      const dimension = Object.freeze({ ...shape, ...identity, kind: "dimension" as const });
      dimensionLayout(dimension);
      return dimension;
    }
    case "polyline": {
      const closed = boolean(data.closed, "polyline closure");
      let vertices: readonly PolylineVertex[];
      if (version < 4) {
        fields(data, [...common, "points", "closed"], "polyline");
        if (!Array.isArray(data.points)) throw new Error("Invalid polyline point list.");
        vertices = straightPolyline(data.points.map(point), closed).vertices.map(vertex => Object.freeze(vertex));
      } else {
        fields(data, [...common, "vertices", "closed"], "polyline");
        if (!Array.isArray(data.vertices)) throw new Error("Invalid polyline vertex list.");
        vertices = data.vertices.map(value => {
          const vertex = record(value, "polyline vertex");
          fields(vertex, version >= 17 ? ["point", "bulge", "width"] : ["point", "bulge"], "polyline vertex");
          const position = point(vertex.point);
          const bulge = number(vertex.bulge, "polyline bulge");
          if (vertex.width === undefined) return Object.freeze({ point: position, bulge });
          const dimensions = record(vertex.width, "polyline vertex width");
          fields(dimensions, ["start", "end"], "polyline vertex width");
          const width = normalizePolylineWidth(number(dimensions.start, "start width"), number(dimensions.end, "end width"));
          return Object.freeze({ point: position, bulge, ...(width ? { width } : {}) });
        });
      }
      const curvedClosure = version >= 4 && vertices.length === 2 && vertices.some(vertex => vertex.bulge !== 0);
      if (vertices.length < (closed && !curvedClosure ? 3 : 2)) {
        throw new Error(closed ? "A closed straight polyline needs three vertices. A curved one needs at least two." : "A polyline needs at least two vertices.");
      }
      if (vertices.some((vertex, i) => i > 0 && samePoint(vertex.point, vertices[i - 1].point)) ||
          (closed && samePoint(vertices[0].point, vertices.at(-1)!.point))) {
        throw new Error("Polyline has consecutive duplicate vertices.");
      }
      const polyline = Object.freeze({ ...identity, kind: "polyline" as const, vertices: Object.freeze(vertices), closed });
      polylineWidthInk(polyline);
      if (vertices.some((vertex, index) => vertex.bulge !== 0 && (closed || index < vertices.length - 1))) polylineSegments(polyline);
      return polyline;
    }
    default:
      throw new Error(`Unsupported entity kind "${String(data.kind)}".`);
  }
}

function entity(value: unknown, version: DocumentVersion): Entity {
  const data = record(value, "entity");
  if (data.kind !== "insert") return primitiveEntity(data, version);
  if (version < 5) throw new Error("Block instances require CAD Studio document version 5.");
  fields(data, ["kind", "id", "layerId", "blockId", "position", "rotation", "scale", ...(version >= 8 ? ["handedness"] : [])], "insert");
  const scale = number(data.scale, "uniform block scale");
  if (scale <= 0) throw new Error("Block scale must be positive and uniform.");
  const rotation = number(data.rotation, "block rotation");
  if (rotation < 0 || rotation >= 360) throw new Error("Block rotation must be in [0°, 360°).");
  return Object.freeze({ kind: "insert", id: nonempty(data.id, "entity ID"), layerId: nonempty(data.layerId, "entity layer ID"),
    blockId: nonempty(data.blockId, "block reference ID"), position: point(data.position), rotation, scale, handedness: handedness(data.handedness, version) });
}

export function validateExchangeEntity(value: unknown): Entity {
  return entity(value, currentDocumentVersion);
}

function blockDefinition(value: unknown, layerIds: ReadonlySet<string>, version: DocumentVersion): BlockDefinition {
  const data = record(value, "block definition");
  fields(data, ["id", "name", "basePoint", "entities"], "block definition");
  if (!Array.isArray(data.entities) || !data.entities.length) throw new Error("A block definition needs at least one member.");
  const entities = data.entities.map(member => {
    if (version < 7 && record(member, "block member").kind === "insert") {
      throw new Error("Nested block members require CAD Studio document version 7.");
    }
    return entity(member, version);
  });
  if (new Set(entities.map(member => member.id)).size !== entities.length) throw new Error("Duplicate block member ID.");
  if (entities.some(member => !layerIds.has(member.layerId))) throw new Error("Block member refers to a missing layer.");
  return Object.freeze({ id: nonempty(data.id, "block definition ID"), name: nonempty(data.name, "block name"),
    basePoint: point(data.basePoint), entities: Object.freeze(entities) });
}

const trustedSolids = new WeakSet<object>();

function parseSolidProfile(value: unknown): SolidProfile {
  const data = record(value, "solid profile");
  if (data.kind === "circle") {
    fields(data, ["kind", "center", "radius"], "solid profile");
    return Object.freeze({ kind: "circle", ...radialGeometry(data) });
  }
  if (data.kind !== "polyline") throw new Error("A solid profile must be a circle or a closed polyline.");
  fields(data, ["kind", "vertices", "closed"], "solid profile");
  if (data.closed !== true) throw new Error("A solid profile polyline must be closed.");
  if (!Array.isArray(data.vertices)) throw new Error("Invalid solid profile vertex list.");
  const vertices = data.vertices.map(item => {
    const vertex = record(item, "solid profile vertex");
    fields(vertex, ["point", "bulge"], "solid profile vertex");
    return Object.freeze({ point: point(vertex.point), bulge: number(vertex.bulge, "solid profile bulge") });
  });
  return Object.freeze({ kind: "polyline", closed: true, vertices: Object.freeze(vertices) });
}

/** The profile a solid stores for a drawing shape: geometry only, without identity, layer or width. */
export function solidProfileOf(shape: Shape): SolidProfile {
  if (shape.kind === "circle") return parseSolidProfile({ kind: "circle", center: shape.center, radius: shape.radius });
  if (shape.kind !== "polyline") throw new Error("A solid profile must be a circle or a closed polyline.");
  return parseSolidProfile({
    kind: "polyline", closed: shape.closed,
    vertices: shape.vertices.map(({ point, bulge }) => ({ point, bulge })),
  });
}

function solidFeature(value: unknown): SolidFeature {
  if (value !== null && typeof value === "object" && trustedSolids.has(value)) return value as SolidFeature;
  const data = record(value, "solid");
  if (data.kind !== "revolve") throw new Error("Unsupported solid kind. This version stores revolved solids only.");
  fields(data, ["kind", "id", "layerId", "profile", "axisStart", "axisEnd", "angleDegrees"], "solid");
  const solid: SolidFeature = Object.freeze({
    kind: "revolve", id: nonempty(data.id, "solid ID"), layerId: nonempty(data.layerId, "solid layer ID"),
    profile: parseSolidProfile(data.profile), axisStart: point(data.axisStart), axisEnd: point(data.axisEnd),
    angleDegrees: number(data.angleDegrees, "solid sweep angle"),
  });
  // A stored solid must still be a sweep the kernel is allowed to build.
  try {
    planRevolve(solid.profile, solid.axisStart, solid.axisEnd, solid.angleDegrees);
  } catch (error) {
    throw new Error(`Solid "${solid.id}" cannot be rebuilt. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  trustedSolids.add(solid);
  return solid;
}

export function validateDocument(value: unknown): CadDocument {
  const data = record(value, "document");
  const version = data.version;
  if (data.format !== "cad-studio" || (version !== 1 && version !== 2 && version !== 3 && version !== 4 && version !== 5 && version !== 6 && version !== 7 && version !== 8 && version !== 9 && version !== 10 && version !== 11 && version !== 12 && version !== 13 && version !== 14 && version !== 15 && version !== 16 && version !== 17 && version !== 18 && version !== 19 && version !== currentDocumentVersion)) throw new Error("Unsupported CAD Studio document format or version.");
  const common = ["format", "version", "name", "units", "activeLayerId", "layers", "entities"];
  fields(data, version >= 5 ? [...common, "blocks", ...(version >= 8 ? ["mirrorText"] : []), ...(version >= 9 ? ["dwgImport"] : []), ...(version >= 20 ? ["solids"] : [])] : common, "document");
  const mirrorText = version >= 8 ? boolean(data.mirrorText, "MIRRTEXT") : false;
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
  const definitions = version >= 5 ? data.blocks : [];
  if (!Array.isArray(definitions)) throw new Error("Invalid block definition list.");
  const blocks = definitions.map(value => blockDefinition(value, layerIds, version));
  if (new Set(blocks.map(block => block.id)).size !== blocks.length) throw new Error("Duplicate block definition ID.");
  if (new Set(blocks.map(block => blockNameKey(block.name))).size !== blocks.length) throw new Error("Duplicate block name.");
  const entities = data.entities.map(item => entity(item, version));
  if (new Set(entities.map(item => item.id)).size !== entities.length) throw new Error("Duplicate entity ID.");
  if (entities.some(item => !layerIds.has(item.layerId))) throw new Error("Entity refers to a missing layer.");
  const stored = version >= 20 ? data.solids : [];
  if (!Array.isArray(stored)) throw new Error("Invalid solid list.");
  const solids = stored.map(solidFeature);
  const entityIds = new Set(entities.map(item => item.id));
  if (new Set(solids.map(item => item.id)).size !== solids.length) throw new Error("Duplicate solid ID.");
  if (solids.some(item => entityIds.has(item.id))) throw new Error("A solid and an entity share an ID.");
  if (solids.some(item => !layerIds.has(item.layerId))) throw new Error("Solid refers to a missing layer.");
  const document: CadDocument = Object.freeze({
    format: "cad-studio", version: currentDocumentVersion, mirrorText, name, units, activeLayerId,
    ...(data.dwgImport === undefined ? {} : { dwgImport: validateDwgReport(data.dwgImport) }),
    layers: Object.freeze(layers), blocks: Object.freeze(blocks), entities: Object.freeze(entities),
    solids: Object.freeze(solids),
  });
  validateBlockGraph(document);
  validateBlockProjection(document, member => primitiveEntity(member, currentDocumentVersion));
  return document;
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

function offsetBy(delta: Point): (position: Point) => Point {
  return position => ({ x: position.x + delta.x, y: position.y + delta.y });
}

function requireEditableLayer(document: CadDocument, id: string): void {
  const target = document.layers.find(item => item.id === id);
  if (!target) throw new Error("Layer does not exist.");
  if (target.locked || !target.visible) throw new Error(`Layer "${target.name}" must be visible and unlocked.`);
}

function apply(document: CadDocument, command: CadCommand): CadDocument {
  const requireEditable = (id: string) => requireEditableLayer(document, id);
  const editableEntities = (ids: ReadonlySet<string>) => {
    const entities = new Map<string, Entity>();
    for (const item of document.entities) {
      if (ids.has(item.id)) {
        requireEditable(item.layerId);
        entities.set(item.id, item);
      }
    }
    if (entities.size !== ids.size) {
      const missing = [...ids].find(id => !entities.has(id));
      throw new Error(`Entity "${missing}" does not exist.`);
    }
    return entities;
  };
  switch (command.type) {
    case "add":
    case "add-many": {
      const additions = command.type === "add" ? [command.entity] : command.entities;
      for (const layerId of new Set(additions.map(item => item.layerId))) requireEditable(layerId);
      return additions.length ? { ...document, entities: [...document.entities, ...additions] } : document;
    }
    case "add-solid":
      requireEditable(command.solid.layerId);
      return { ...document, solids: [...document.solids, command.solid] };
    case "delete-solid": {
      const ids = new Set(command.ids);
      if (!ids.size) return document;
      const missing = [...ids].find(id => !document.solids.some(item => item.id === id));
      if (missing !== undefined) throw new Error(`Solid "${missing}" does not exist.`);
      for (const item of document.solids) if (ids.has(item.id)) requireEditable(item.layerId);
      return { ...document, solids: document.solids.filter(item => !ids.has(item.id)) };
    }
    case "edit-geometry": {
      const item = editableEntities(new Set([command.id])).get(command.id)!;
      if (command.geometry.kind !== item.kind) throw new Error("Properties editing preserves the entity type.");
      if (item.kind === "insert" && command.geometry.kind === "insert" && command.geometry.blockId !== item.blockId) {
        throw new Error("Properties preserves the block definition reference.");
      }
      const updated = entity({ ...command.geometry, id: item.id, layerId: item.layerId }, document.version);
      if (JSON.stringify(item) === JSON.stringify(updated)) return document;
      return { ...document, entities: document.entities.map(candidate => candidate === item ? updated : candidate) };
    }
    case "define-block":
    case "redefine-block": {
      const selected = editableEntities(new Set(command.sourceIds));
      const members = [...selected.values()];
      if (!members.length) throw new Error("Select geometry or block instances for the block.");
      const basePoint = point(command.basePoint);
      if (command.type === "redefine-block") {
        const old = document.blocks.find(block => block.id === command.blockId);
        if (!old) throw new Error("The block definition does not exist.");
        const affected = affectedBlockIds(document, old.id);
        for (const instance of document.entities) {
          if (instance.kind === "insert" && affected.has(instance.blockId)) requireEditable(instance.layerId);
        }
        const definition = { ...old, basePoint, entities: members };
        if (JSON.stringify(definition) === JSON.stringify(old)) return document;
        return { ...document, blocks: document.blocks.map(block => block === old ? definition : block) };
      }
      const blocks = [...document.blocks, { id: command.blockId, name: command.name, basePoint, entities: members }];
      if (command.instanceId === undefined) return { ...document, blocks };
      requireEditable(document.activeLayerId);
      if (document.entities.some(item => item.id === command.instanceId)) throw new Error("Duplicate entity ID.");
      const instance: BlockInstance = { kind: "insert", id: command.instanceId, layerId: document.activeLayerId,
        blockId: command.blockId, position: basePoint, rotation: 0, scale: 1, handedness: 1 };
      const entities = document.entities.filter(item => !selected.has(item.id));
      return { ...document, blocks, entities: [...entities, instance] };
    }
    case "fillet":
    case "chamfer": {
      if (command.firstId === command.secondId) throw new Error("Pick two distinct line entities.");
      const trim = command.trim === undefined ? true : boolean(command.trim, "corner trim mode");
      const ids = new Set([command.firstId, command.secondId]);
      const operands = trim ? editableEntities(ids) : new Map([...ids].map(id => {
        const item = document.entities.find(candidate => candidate.id === id);
        if (!item) throw new Error(`Entity "${id}" does not exist.`);
        if (!document.layers.find(layer => layer.id === item.layerId)?.visible) {
          throw new Error(`Entity "${id}" is on a hidden layer.`);
        }
        return [id, item];
      }));
      const first = operands.get(command.firstId)!;
      const second = operands.get(command.secondId)!;
      const operation = command.type === "fillet" ? { kind: "fillet" as const, radius: command.radius } :
        { kind: "chamfer" as const, firstDistance: command.firstDistance, secondDistance: command.secondDistance };
      if (first.kind === "insert" || second.kind === "insert") throw new Error("Explode block instances before editing their corners.");
      const result = cornerGeometry(first, second, command.firstPick, command.secondPick, operation, trim);
      const changed = (item: Entity, replacement: typeof result.first) => item.kind === "line" &&
        (!samePoint(item.start, replacement.start) || !samePoint(item.end, replacement.end));
      const firstChanged = trim && changed(first, result.first);
      const secondChanged = trim && changed(second, result.second);
      if (!firstChanged && !secondChanged && !result.join) return document;
      const entities = document.entities.map(item => {
        if (firstChanged && item === first) return { ...item, ...result.first };
        if (secondChanged && item === second) return { ...item, ...result.second };
        return item;
      });
      if (result.join) {
        const layerId = first.layerId === second.layerId ? first.layerId : document.activeLayerId;
        requireEditable(layerId);
        if (!command.joinId) throw new Error("Creating the corner join requires a new entity ID.");
        entities.push({ ...result.join, id: command.joinId, layerId });
      }
      return { ...document, entities };
    }
    case "offset": {
      const plan = "request" in command
        ? planOffset(document, command.targetId, command.request, command.options)
        : planOffset(document, command.targetId, { kind: "distance", distance: command.distance, side: command.side }, { gapMode: command.gapMode });
      return applyOffsetResult(document, plan, command.newIds);
    }
    case "trim":
    case "extend": {
      const target = editableEntities(new Set([command.targetId])).get(command.targetId)!;
      const entities = new Map(document.entities.map(item => [item.id, item]));
      const visibleLayerIds = new Set(document.layers.filter(layer => layer.visible).map(layer => layer.id));
      const boundaryIds = new Set(command.boundaryIds);
      boundaryIds.delete(target.id);
      const boundaries = Array.from(boundaryIds, id => {
        const boundary = entities.get(id);
        if (!boundary) throw new Error(`Boundary "${id}" does not exist.`);
        if (!visibleLayerIds.has(boundary.layerId)) throw new Error(`Boundary "${id}" is on a hidden layer.`);
        if (boundary.kind === "insert") throw new Error("Explode the block instance before using it as a Trim or Extend boundary.");
        return boundary;
      });
      if (target.kind === "insert") throw new Error("Explode the block instance before Trim or Extend.");
      const pieces = command.type === "trim"
        ? trimGeometry(target, boundaries, command.pick)
        : [extendGeometry(target, boundaries, command.endpoint)];
      const edited: Entity[] = [{ ...pieces[0], id: target.id, layerId: target.layerId }];
      if (pieces.length > 1) {
        if (command.type !== "trim" || !command.splitId) throw new Error("Splitting the target requires a new entity ID.");
        edited.push({ ...pieces[1], id: command.splitId, layerId: target.layerId });
      }
      return { ...document, entities: document.entities.flatMap(item => item === target ? edited : [item]) };
    }
    case "copy": {
      if (!command.copies.length) return document;
      const project = offsetBy(point(command.delta));
      const sources = editableEntities(new Set(command.copies.map(copy => copy.id)));
      const copies = command.copies.map(({ id, newId }) => ({ ...transformEntity(sources.get(id)!, project), id: newId }));
      return { ...document, entities: [...document.entities, ...copies] };
    }
    case "mirror": {
      const reflection = reflectionFrame(point(command.axisStart), point(command.axisEnd));
      const erase = command.erase === undefined ? false : boolean(command.erase, "erase source");
      if (!command.copies.length) return document;
      const ids = new Set(command.copies.map(copy => copy.id));
      if (ids.size !== command.copies.length) throw new Error("Mirror requires each source entity only once.");
      const sources = editableEntities(ids);
      if (erase) {
        const entities = document.entities.map(item => {
          if (!ids.has(item.id)) return item;
          const result = transformEntity(item, reflection.project, 1, 0, -1, reflection, document.mirrorText);
          return JSON.stringify(result) === JSON.stringify(item) ? item : result;
        });
        return entities.every((item, index) => item === document.entities[index]) ? document : { ...document, entities };
      }
      const copies = command.copies.map(({ id, newId }) => {
        if (!newId) throw new Error("Keeping a Mirror source requires a new entity ID.");
        return { ...transformEntity(sources.get(id)!, reflection.project, 1, 0, -1, reflection, document.mirrorText), id: newId };
      });
      return { ...document, entities: [...document.entities, ...copies] };
    }
    case "move":
    case "delete":
    case "rotate":
    case "scale": {
      const ids = new Set(command.ids);
      if (!ids.size) return document;
      editableEntities(ids);
      if (command.type === "delete") return { ...document, entities: document.entities.filter(item => !ids.has(item.id)) };

      let project: (position: Point) => Point;
      let factor = 1;
      let angle = 0;
      if (command.type === "move") {
        const delta = point(command.delta);
        if (delta.x === 0 && delta.y === 0) return document;
        project = offsetBy(delta);
      } else if (command.type === "scale") {
        const base = point(command.base);
        factor = number(command.factor, "scale factor");
        if (factor <= 0) throw new Error("Scale factor must be positive.");
        if (factor === 1) return document;
        project = position => ({
          x: base.x + (position.x - base.x) * factor,
          y: base.y + (position.y - base.y) * factor,
        });
      } else {
        const base = point(command.base);
        angle = normalizeAngle(number(command.angle, "rotation angle"));
        if (angle === 0) return document;
        const { x: cos, y: sin } = angleComponents(angle);
        project = position => {
          const x = position.x - base.x;
          const y = position.y - base.y;
          return { x: base.x + x * cos - y * sin, y: base.y + x * sin + y * cos };
        };
      }
      return { ...document, entities: document.entities.map(item => ids.has(item.id) ? transformEntity(item, project, factor, angle) : item) };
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
    case "set-mirrtext": {
      const mirrorText = boolean(command.enabled, "MIRRTEXT");
      return document.mirrorText === mirrorText ? document : { ...document, mirrorText };
    }
    case "rename":
      return command.name === document.name ? document : { ...document, name: command.name };
  }
}

type OffsetPlan = Readonly<{ source: Entity; shapes: readonly Shape[]; layerId: string; eraseSource: boolean }>;

function planOffset(document: CadDocument, targetId: string, request: OffsetRequest, options: OffsetOptions = {}): OffsetPlan {
  const source = document.entities.find(entity => entity.id === targetId);
  if (!source) throw new Error(`Entity "${targetId}" does not exist.`);
  requireEditableLayer(document, source.layerId);
  if (source.kind === "insert") throw new Error("Explode the block instance before Offset.");
  if (source.kind === "ellipse") throw new Error("Offset is not available for ellipses. Use an ellipse with the required axis lengths.");
  const layerId = options.layer === "current" ? document.activeLayerId : source.layerId;
  requireEditableLayer(document, layerId);
  return { source, layerId, eraseSource: options.eraseSource ?? false, shapes: offsetRequestGeometry(source, request, options.gapMode) };
}

function applyOffsetResult(document: CadDocument, { source, shapes, layerId, eraseSource }: OffsetPlan, ids: readonly string[]): CadDocument {
  if (shapes.length !== ids.length) throw new Error("Provide one new entity ID for each Offset result.");
  if (!shapes.length) return document;
  const copies = shapes.map((shape, index): Entity => ({ ...shape, id: ids[index], layerId }));
  if (eraseSource && ids.includes(source.id)) throw new Error("Offset requires a new entity ID even when Erase is enabled.");
  return { ...document, entities: document.entities.flatMap(entity => entity !== source ? [entity]
    : eraseSource ? copies : [source, ...copies]) };
}

type Revision = Readonly<{ document: CadDocument; id: number }>;

export class History {
  #current: Revision;
  #nextRevision = 1;
  #changeSerial = 0;
  #past: Revision[] = [];
  #future: Revision[] = [];

  constructor(document = createDocument()) { this.#current = { document: validateDocument(document), id: 0 }; }
  get document() { return this.#current.document; }
  get revision() { return this.#current.id; }
  get changeSerial() { return this.#changeSerial; }
  get undoDepth() { return this.#past.length; }
  get canUndo() { return this.undoDepth > 0; }
  get canRedo() { return this.#future.length > 0; }

  execute(command: CadCommand | readonly CadCommand[]): boolean {
    const commands: readonly CadCommand[] = Array.isArray(command) ? command : [command as CadCommand];
    let next = this.document;
    for (const step of commands) {
      const candidate = apply(next, step);
      if (candidate !== next) next = validateDocument(candidate);
    }
    return this.#commit(next);
  }

  #commit(next: CadDocument): boolean {
    if (next === this.document) return false;
    this.#past.push(this.#current);
    if (this.#past.length > 100) this.#past.shift();
    this.#current = { document: next, id: this.#nextRevision++ };
    this.#changeSerial++;
    this.#future = [];
    return true;
  }

  editSpline(targetId: string, operation: SplineEdit): Readonly<{ changed: boolean; removedFitData: boolean }> {
    const target = this.document.entities.find(item => item.id === targetId);
    if (target?.kind !== "spline") throw new Error("Select a spline to edit its control frame.");
    requireEditableLayer(this.document, target.layerId);
    const { spline, removedFitData } = planSplineEdit(target, operation);
    const changed = spline !== target && this.execute({ type: "edit-geometry", id: targetId, geometry: spline });
    return { changed, removedFitData: changed && removedFitData };
  }

  preparePolylineConversion(targetId: string, request: PolylineConversionRequest) {
    const original = this.#current;
    const serial = this.changeSerial;
    const target = original.document.entities.find(item => item.id === targetId);
    if (target?.kind !== "line" && target?.kind !== "arc" && target?.kind !== "spline") {
      throw new Error("Select a standalone line, arc or spline to convert to polyline.");
    }
    requireEditableLayer(original.document, target.layerId);
    const policy = request.source ?? "keep";
    if (policy !== "keep" && policy !== "replace") throw new Error("Choose whether to keep or replace the conversion source.");
    const plan = planPolylineConversion(target, request);
    const shapes = plan.polylines.map(shape => primitiveEntity({ ...shape, id: targetId, layerId: target.layerId }, original.document.version));
    const commit = (createId: () => string): Readonly<{ changed: boolean; ids: readonly string[] }> => {
      if (serial !== this.changeSerial) throw new Error("The drawing changed. Preview the conversion again.");
      const ids = shapes.map((_, index) => policy === "replace" && index === 0 ? targetId : createId());
      if (serial !== this.changeSerial) throw new Error("The drawing changed while preparing the polyline conversion.");
      const occupied = new Set(original.document.entities.map(item => item.id));
      const newIds = policy === "replace" ? ids.slice(1) : ids;
      if (new Set(ids).size !== ids.length || newIds.some(value => occupied.has(value))) {
        throw new Error("Polyline conversion output IDs must be new and distinct.");
      }
      const results = shapes.map((shape, index) => ({ ...shape, id: ids[index] }));
      const entities = policy === "replace"
        ? original.document.entities.flatMap(item => item === target ? results : [item])
        : [...original.document.entities, ...results];
      const changed = this.#commit(validateDocument({ ...original.document, entities }));
      return { changed, ids };
    };
    return { plan, commit };
  }

  convertToPolyline(targetId: string, request: PolylineConversionRequest, createId: () => string) {
    return this.preparePolylineConversion(targetId, request).commit(createId);
  }

  offsetEntity(targetId: string, distance: number, side: Point, createId: () => string, gapMode: OffsetGapMode = 0) {
    return this.offsetEntityRequest(targetId, { kind: "distance", distance, side }, createId, { gapMode });
  }

  offsetEntityRequest(targetId: string, request: OffsetRequest, createId: () => string, options?: OffsetOptions) {
    const start = this.#current;
    const serial = this.changeSerial;
    const plan = planOffset(start.document, targetId, request, options);
    const outputIds = plan.shapes.map(() => createId());
    if (serial !== this.changeSerial) throw new Error("The drawing changed while preparing the offset.");
    const next = applyOffsetResult(start.document, plan, outputIds);
    const changed = next === start.document ? false : this.#commit(validateDocument(next));
    return { changed, outputIds };
  }

  breakEntity(id: string, first: Point, second: Point | undefined, createId: () => string) {
    const start = this.#current;
    const serial = this.changeSerial;
    const source = start.document.entities.find(item => item.id === id);
    if (!source) throw new Error(`Entity "${id}" does not exist.`);
    requireEditableLayer(start.document, source.layerId);
    if (source.kind === "insert") throw new Error("Explode the block instance before Break.");
    const result = breakGeometry(source, first, second);
    if (!result.changed) return { changed: false, pieceIds: [id], projectedPoints: result.projectedPoints };
    const prepared = result.pieces.map(shape => primitiveEntity({ ...shape, id, layerId: source.layerId }, start.document.version));
    const pieces = prepared.map((shape, index): Entity => index === 0 ? shape : { ...shape, id: createId() });
    if (serial !== this.changeSerial) throw new Error("The drawing changed while preparing the break.");
    const entities = start.document.entities.flatMap(item => item === source ? pieces : [item]);
    const changed = this.#commit(validateDocument({ ...start.document, entities }));
    return {
      changed, pieceIds: pieces.map(piece => piece.id), projectedPoints: result.projectedPoints,
      ...("removedFitData" in result && result.removedFitData ? { removedFitData: true as const } : {}),
      ...("removedExchangeTolerances" in result && result.removedExchangeTolerances ? { removedExchangeTolerances: true as const } : {}),
    };
  }

  joinEntities(sourceId: string, candidateIds: readonly string[], close = false) {
    const document = this.document;
    const source = document.entities.find(item => item.id === sourceId);
    if (!source) throw new Error(`Entity "${sourceId}" does not exist.`);
    requireEditableLayer(document, source.layerId);
    if (source.kind === "insert") throw new Error("Explode the block instance before using it as a Join source.");
    const candidates = new Set(candidateIds);
    candidates.delete(sourceId);
    const inputs = document.entities.filter(item => candidates.delete(item.id));
    if (candidates.size) throw new Error(`Entity "${candidates.values().next().value}" does not exist.`);
    const { shape, ...report } = joinGeometry(source, inputs, close);
    if (!close && !report.consumedIds.length) return { changed: false, sourceId, ...report };

    const changed = this.#commitJoinPlans([{ outputId: sourceId, shape, consumedIds: report.consumedIds }]);
    return { changed, sourceId, ...report };
  }

  joinMultiple(ids: readonly string[]) {
    const requested = new Set(ids);
    const inputs = this.document.entities.filter(item => requested.delete(item.id));
    if (requested.size) throw new Error(`Entity "${requested.values().next().value}" does not exist.`);
    const { plans, ...report } = joinMultipleGeometry(inputs);
    const changed = this.#commitJoinPlans(plans);
    const groups = plans.map(({ outputId, shape, consumedIds, intervals }) => ({ outputId, kind: shape.kind, consumedIds,
      ...(intervals ? { intervals } : {}) }));
    return { changed, groups, ...report };
  }

  #commitJoinPlans(plans: readonly { outputId: string; shape: Shape; consumedIds: readonly string[] }[]) {
    if (!plans.length) return false;
    const document = this.document;
    const consumed = new Set(plans.flatMap(plan => plan.consumedIds));
    const outputs = new Map(plans.map(plan => [plan.outputId, plan.shape]));
    const entities: Entity[] = [];
    for (const item of document.entities) {
      const shape = outputs.get(item.id);
      if (shape || consumed.has(item.id)) requireEditableLayer(document, item.layerId);
      if (!consumed.has(item.id)) entities.push(shape ? { ...shape, id: item.id, layerId: item.layerId } : item);
    }
    return this.#commit(validateDocument({ ...document, entities }));
  }

  explodeEntities(ids: readonly string[], createId: () => string) {
    const start = this.#current;
    const requested = new Set(ids);
    const sources = start.document.entities.filter(item => requested.delete(item.id));
    if (requested.size) throw new Error(`Entity "${requested.values().next().value}" does not exist.`);
    for (const source of sources) requireWidthlessPolyline(source, "Explode");
    const explodedIds: string[] = [];
    const entities: Entity[] = [];
    const skipped: { id: string; kind: Entity["kind"] }[] = [];
    const world = sources.some(source => source.kind === "insert")
      ? new Map(projectedEntities(start.document).map(group => [group.owner.id, group]))
      : undefined;
    for (const source of sources) {
      if (source.kind === "insert" && world) {
        explodedIds.push(source.id);
        for (const member of explodeBlockMembers(start.document, source, world.get(source.id)!)) {
          entities.push({ ...member, id: createId() });
        }
        continue;
      }
      if (source.kind !== "polyline") {
        skipped.push({ id: source.id, kind: source.kind });
        continue;
      }
      explodedIds.push(source.id);
      for (const [index, segment] of polylineSegments(source).entries()) {
        let shape: Shape;
        try {
          shape = segment.kind === "arc" ? canonicalPolylineArc(segment) : segment;
        } catch (error) {
          if (!(error instanceof CanonicalPolylineArcError)) throw error;
          throw new Error(`Cannot explode polyline "${source.id}", segment ${index + 1}, as a precise standalone arc. Keep the polyline or try moving it nearer the origin. ${error.message}`, { cause: error });
        }
        entities.push({ ...shape, layerId: source.layerId, id: createId() });
      }
    }
    if (start !== this.#current) throw new Error("The drawing changed while preparing the explode operation.");
    const changed = this.execute([
      { type: "add-many", entities },
      { type: "delete", ids: explodedIds },
    ]);
    return { changed, explodedIds, pieceIds: entities.map(item => item.id), skipped };
  }

  applyPolylineCorners(
    id: string, operation: CornerOperation, selection: PolylineCornerSelection, trim: boolean, createId: () => string,
  ) {
    const start = this.#current;
    const item = start.document.entities.find(candidate => candidate.id === id);
    if (item?.kind === "insert") throw new Error("Explode the block instance before editing its corners.");
    if (!item || item.kind !== "polyline") throw new Error("Choose an existing polyline.");
    if (!start.document.layers.find(layer => layer.id === item.layerId)?.visible) {
      throw new Error(`Entity "${id}" is on a hidden layer.`);
    }
    const result = polylineCornerGeometry(item, operation, selection, trim);
    const commands: CadCommand[] = [];
    if (result.polyline !== item) {
      commands.push({ type: "edit-geometry", id, geometry: result.polyline });
    }
    if (result.joins.length) {
      const entities = result.joins.map(join => ({ ...join, id: createId(), layerId: item.layerId }));
      commands.push({ type: "add-many", entities });
    }
    if (start !== this.#current) throw new Error("The drawing changed while preparing the corners.");
    return { ...result, changed: this.execute(commands) };
  }

  undo(expectedRevision?: number): boolean {
    if (expectedRevision !== undefined && expectedRevision !== this.revision) return false;
    const previous = this.#past.pop();
    if (!previous) return false;
    this.#future.push(this.#current);
    this.#current = previous;
    this.#changeSerial++;
    return true;
  }

  redo(): boolean {
    const next = this.#future.pop();
    if (!next) return false;
    this.#past.push(this.#current);
    this.#current = next;
    this.#changeSerial++;
    return true;
  }

  replace(document: CadDocument) {
    this.#current = { document: validateDocument(document), id: this.#nextRevision++ };
    this.#changeSerial++;
    this.#past = [];
    this.#future = [];
  }
}

export function snapCandidates(item: PrimitiveEntity): readonly SnapCandidate[] {
  return shapeSnapCandidates(item);
}

export function visibleEntities(document: CadDocument): readonly Entity[] {
  const visible = new Set(document.layers.filter(item => item.visible).map(item => item.id));
  return document.entities.filter(item => visible.has(item.layerId));
}

export function bounds(entities: readonly Shape[]) {
  if (!entities.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const item of entities) {
    for (const position of extentPoints(item)) {
      minX = Math.min(minX, position.x);
      minY = Math.min(minY, position.y);
      maxX = Math.max(maxX, position.x);
      maxY = Math.max(maxY, position.y);
    }
  }
  return { minX, minY, maxX, maxY };
}
