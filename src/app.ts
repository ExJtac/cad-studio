import { removedSplineEdgeData } from "./spline-slice.ts";
import type { PolylineConversionRequest } from "./polyline-conversion.ts";
import { planSplineEdit, splineEditNotice, type SplineEdit } from "./spline-edit.ts";
import { createControlSpline, svgSplinePath, type Spline } from "./spline.ts";
import { createFitSpline } from "./spline-fit.ts";
import { splineCommandSyntax, splineEditFromCommand, splineEditSyntax, splineForm, splineFromCommand, splineNumbers, splineParameterization, splineTangent } from "./spline-input.ts";
import type { OffsetGapMode, OffsetOptions, OffsetRequest } from "./offset.ts";
import { arcLengthParameterAtPick, pickProjectedSegment } from "./curve-projection.ts";
import { radialSourceFrame, type CurvedDimensionSource, type RadialExtensionStyle, type RadialSource } from "./radial-source.ts";
import type { ArcLengthSymbol } from "./arc-cap-label.ts";
import { drawingFileLimit, dwgReportSummary, dwgWasmCeilingMiB, type DwgImportReport } from "./dwg-report.ts";
import { readDwgFile } from "./dwg-open.ts";
import { createModelView } from "./model-view.ts";
import { createRevolveDialog } from "./revolve-dialog.ts";
import { GeometryDomainError, roundLatticeRatio } from "./analytic.ts";
import { circleFromDiameter, circleFromDiameterEndpoints, circleFromRadius, circleThroughPoints } from "./circle.ts";
import { arcConstruction, tangentArcFromVector, unitDirection, type ArcConstruction } from "./arc-construction.ts";
import { AuthoredContinuation, continuationFrame, tangentLineFromVector } from "./path-continuation.ts";
import { rectangleConstruction, rectanglePlacementQuadrant, type RectangleCorner, type RectangleDefinition,
  type RectangleOptions, type RectangleQuadrant } from "./rectangle.ts";
import { threeTangentCircle } from "./three-tangent-circle.ts";
import { tangentCircle, type TangencyPick } from "./tangent-circle.ts";
import { ellipseFromAxis, isFullEllipse } from "./ellipse.ts";
import { projectBreakPoint } from "./break.ts";
import "./style.css";
import { blockNameKey, projectedEntities, projectedSnapCandidates, visibleProjectedEntities } from "./blocks.ts";
import {
  History, bounds, createDocument, parseDocument, serializeDocument, solidProfileOf, validateDocument,
  unitMillimetres, visibleEntities, type CadCommand, type CadDocument, type Entity, type InsertShape, type Layer, type Point, type Shape, type SolidFeature, type Unit,
} from "./cad.ts";
import { arcFromAngles, arcPointAt, direction, rectangleShape, samePoint, shapeOutline, snapModeLabels, svgArcPath, svgCurvePath, svgEllipsePath, svgWidthInkPath, type OutlinePrimitive, type SnapCandidate, type SnapMode } from "./geometry.ts";
import { dxfImportCoverage, readDxf, writeDxf } from "./dxf.ts";
import { normalizeAngle } from "./angles.ts";
import { commandHelp, isPointToken, mixedPolylineSyntax, noArgumentCommands, parseDisplacement, pointHelp, resolvePoint, resolvePoints, scalar, tokenizeCommand } from "./command-input.ts";
import { CAD_TEXT_FONT, projectTextPaths, TEXT_LIMIT } from "./typography.ts";
import { angularCircleFirstAngle, angularCircleRim, angularCircleWithSecond, angularDimensionFromSource, angularLineVertex, arcLengthDimensionFromSource, defaultJogAngle, dimensionFromPoints, dimensionLayout, joggedRadiusDimensionFromSource, ordinateDimensionFromPoints, radialDimensionFromSource, type AngularCircleSource, type AngularLinePair, type AngularSource, type ArcLengthSpan, type DimensionOrientation, type RadialMode } from "./dimensions.ts";
import { LinearDimensionSeries, type DimensionSeriesMode, type DimensionSeriesEndpoint, type DimensionSeriesProperties, type DimensionSeriesSide } from "./dimension-series.ts";
import { createGeometryEditor } from "./properties-editor.ts";
import { selectInRegion, type RegionSelectionMode } from "./selection.ts";
import { chooseExtendEndpoint, type ExtendEndpoint } from "./edge-edits.ts";
import { zeroPolylineWidth, type PolylineWidth } from "./polyline-width.ts";
import { PolylineDraft, type DraftSegment, type PolylineClosure, type PolylinePendingPick } from "./polyline-draft.ts";
import { polylineSegments, straightPolyline } from "./polyline.ts";
import { isRoundedPolylineCorner, roundedCornerAtVertex, type PolylineCornerSelection } from "./polyline-corner.ts";
import type { CornerEnd, CornerOperation, CornerPick } from "./line-corner.ts";

const html = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number> = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
};
const canvas = document.querySelector<SVGSVGElement>("#drawing")!;
const layerPanel = html("layers");
const solidPanel = html("solids");
const properties = html("properties");
const commandInput = html<HTMLInputElement>("command-input");
const coordinateInput = html<HTMLInputElement>("coordinate-input");
const coordinateForm = html<HTMLFormElement>("coordinate-form");
const reportDialog = html<HTMLDialogElement>("dwg-report-dialog");
const reportOpen = html<HTMLButtonElement>("dwg-report-open");
const reportConfirm = html<HTMLButtonElement>("dwg-import-confirm");
const reportFilter = html<HTMLSelectElement>("dwg-report-filter");
const reportClose = html<HTMLButtonElement>("dwg-report-close");
let displayedDwgReport: DwgImportReport | undefined;
let dwgReportPage = 0;
const openCancel = html<HTMLButtonElement>("open-cancel");
const fileInput = html<HTMLInputElement>("file-input");
const gridInput = html<HTMLInputElement>("grid-spacing");
const nameInput = html<HTMLInputElement>("drawing-name");
const unitsInput = html<HTMLSelectElement>("units");
const exportDialog = html<HTMLDialogElement>("export-dialog");
const textDialog = html<HTMLDialogElement>("text-dialog");
const textPosition = html<HTMLInputElement>("text-position");
const textHeight = html<HTMLInputElement>("text-height");
const textRotation = html<HTMLInputElement>("text-rotation");
const textContent = html<HTMLInputElement>("text-content");
type CircleMode = "radius" | "diameter" | "2p" | "3p" | "ttr" | "ttt";
const circleModeInput = html<HTMLSelectElement>("circle-mode");
const tangentRadius = html<HTMLInputElement>("circle-tangent-radius");
const tangentCreate = html<HTMLButtonElement>("circle-tangent-create");
const circleMode = () => circleModeInput.value as CircleMode;
const tangentMode = () => tool === "circle" && (circleMode() === "ttr" || circleMode() === "ttt");
const tangentOperandCount = () => circleMode() === "ttt" ? 3 : 2;
const circleSizeMode = () => circleMode() === "radius" || circleMode() === "diameter";
const rectangleMode = html<HTMLSelectElement>("rectangle-mode");
const rectangleCorner = html<HTMLSelectElement>("rectangle-corner");
const rectangleRotation = html<HTMLInputElement>("rectangle-rotation");
const rectangleLength = html<HTMLInputElement>("rectangle-length");
const rectangleWidth = html<HTMLInputElement>("rectangle-width");
const rectangleArea = html<HTMLInputElement>("rectangle-area");
const rectangleKnownSide = html<HTMLSelectElement>("rectangle-known-side");
const rectangleRadius = html<HTMLInputElement>("rectangle-radius");
const rectangleChamferX = html<HTMLInputElement>("rectangle-chamfer-x");
const rectangleChamferY = html<HTMLInputElement>("rectangle-chamfer-y");
type ArcMode = "center" | "3p" | "angle" | "chord" | "radius" | "end-angle" | "tangent";
const splineEditMode = html<HTMLSelectElement>("spline-edit-operation");
const splineEditIndex = html<HTMLInputElement>("spline-edit-index");
const splineEditValue = html<HTMLInputElement>("spline-edit-value");
const splineEditKnot = html<HTMLInputElement>("spline-edit-knot");
type SplineEditDraft = { sourceId: string; serial: number; index: number; position?: Point; preview?: Spline };
let splineEditDraft: SplineEditDraft | undefined;
type PreparedPolylineConversion = ReturnType<History["preparePolylineConversion"]>;
let conversionDraft: { sourceId: string; serial: number; prepared?: PreparedPolylineConversion } | undefined;
const splineMethod = html<HTMLSelectElement>("spline-method");
const splineFormInput = html<HTMLSelectElement>("spline-form");
const splineControls = [...html("spline-settings").querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")];
let splinePreview: Spline | undefined;
let splineDraftSerial: number | undefined;
const polylineMode = html<HTMLSelectElement>("polyline-mode");
const polylineStartWidth = html<HTMLInputElement>("polyline-start-width");
const polylineEndWidth = html<HTMLInputElement>("polyline-end-width");
const polylineAngle = html<HTMLInputElement>("polyline-angle");
const polylineRadius = html<HTMLInputElement>("polyline-radius");
const polylineChord = html<HTMLInputElement>("polyline-chord");
const polylineClockwise = html<HTMLInputElement>("polyline-clockwise");
const arcModeInput = html<HTMLSelectElement>("arc-mode");
const arcClockwise = html<HTMLInputElement>("arc-clockwise");
const arcValue = html<HTMLInputElement>("arc-value");
const arcCreate = html<HTMLButtonElement>("arc-create");
const continueLatest = html<HTMLButtonElement>("continue-latest");
const authoredContinuation = new AuthoredContinuation();
const arcMode = () => arcModeInput.value as ArcMode;
const numericArcMode = () => arcMode() !== "center" && arcMode() !== "3p";
const endpointArcMode = () => arcMode() === "radius" || arcMode() === "end-angle" || arcMode() === "tangent";
function arcValuePrompt() {
  switch (arcMode()) {
    case "radius": return "signed radius";
    case "chord": return "signed chord length";
    case "tangent": return "tangent heading";
    default: return "signed included angle";
  }
}
const dimensionMode = html<HTMLSelectElement>("dimension-mode");
const seriesEndpoint = html<HTMLSelectElement>("dimension-series-endpoint");
const seriesProperties = html<HTMLSelectElement>("dimension-series-properties");
const seriesSpacing = html<HTMLInputElement>("dimension-series-spacing");
const seriesSide = html<HTMLSelectElement>("dimension-series-side");
const seriesUndo = html<HTMLButtonElement>("dimension-series-undo");
const seriesReselect = html<HTMLButtonElement>("dimension-series-reselect");
const ordinateAxis = html<HTMLSelectElement>("ordinate-axis");
const joggedAngle = html<HTMLInputElement>("jogged-angle");
const arcLengthPartial = html<HTMLInputElement>("arc-length-partial");
const arcLengthSymbol = html<HTMLSelectElement>("arc-length-symbol");
const dimensionArcExtension = html<HTMLInputElement>("dimension-arc-extension");
const dimensionArcGap = html<HTMLInputElement>("dimension-arc-gap");
const dimensionHeight = html<HTMLInputElement>("dimension-text-height");
const offsetMode = html<HTMLSelectElement>("offset-mode");
const offsetLayer = html<HTMLSelectElement>("offset-layer");
const offsetErase = html<HTMLInputElement>("offset-erase");
const offsetMultiple = html<HTMLInputElement>("offset-multiple");
const offsetUndo = html<HTMLButtonElement>("offset-undo");
const offsetDistance = html<HTMLInputElement>("offset-distance");
const offsetGap = html<HTMLSelectElement>("offset-gap");
const ellipseStart = html<HTMLInputElement>("ellipse-start");
const ellipseEnd = html<HTMLInputElement>("ellipse-end");
const blockDefinitions = html<HTMLSelectElement>("block-definition");
const blockPoint = html<HTMLInputElement>("block-point");
const blockRotation = html<HTMLInputElement>("block-rotation");
const blockScale = html<HTMLInputElement>("block-scale");
const mirrorText = html<HTMLInputElement>("mirror-text");
const mirrorErase = html<HTMLInputElement>("mirror-erase");
const revolveAngle = html<HTMLInputElement>("revolve-angle");
const revolveDialog = createRevolveDialog();
const modelView = createModelView();
const joinClose = html<HTMLInputElement>("join-close");
const cornerScope = html<HTMLSelectElement>("corner-scope");
const cornerTrim = html<HTMLInputElement>("corner-trim");
const filletRadius = html<HTMLInputElement>("fillet-radius");
const chamferFirstDistance = html<HTMLInputElement>("chamfer-first-distance");
const chamferSecondDistance = html<HTMLInputElement>("chamfer-second-distance");
const allSnapModes = Object.keys(snapModeLabels) as SnapMode[];
const enabledSnapModes = new Set(allSnapModes);
const snapModeInputs = new Map<SnapMode, HTMLInputElement>();
textContent.maxLength = TEXT_LIMIT;
const toolDefinitions = {
  select: ["Select", "V", "M5 3l13 10-6 1-2 6z"],
  line: ["Line", "L", "M5 18L18 5M4 18h2m11-13h2"],
  polyline: ["Polyline", "P", "M3 16l5-9 7 10 6-10"],
  spline: ["Spline", "Z", "M2 18c6 0 3-12 10-12s4 12 10 12"],
  convertpolyline: ["Convert to Polyline", "", "M2 18c4 0 5-10 10-10M8 20l5-6 4 2 5-9"],
  splinedit: ["Edit Spline", "U", "M2 18c6 0 3-12 10-12s4 12 10 12M10 6h4m-2-2v4"],
  circle: ["Circle", "C", "M20 12a8 8 0 1 0-16 0 8 8 0 0 0 16 0ZM12 12h.1"],
  ellipse: ["Ellipse", "Y", "M22 12c0 4-4 6-10 6S2 16 2 12s4-6 10-6 10 2 10 6z"],
  ellipticalarc: ["Elliptical Arc", "N", "M2 13c0-4 4-7 10-7s10 3 10 7"],
  arc: ["Arc", "A", "M20 16a8 8 0 1 0-13 2"],
  rectangle: ["Rectangle", "R", "M4 6h16v12H4z"],
  text: ["Text", "X", "M5 7h14M12 7v13m-4 0h8"],
  dimension: ["Dimension", "D", "M4 5v14m16-14v14M4 10h16M7 7l-3 3 3 3m10-6 3 3-3 3"],
  move: ["Move", "M", "M12 3v18M3 12h18M9 6l3-3 3 3m-6 12 3 3 3-3M6 9l-3 3 3 3m12-6 3 3-3 3"],
  copy: ["Copy", "O", "M8 8h12v12H8zM16 8V4H4v12h4"],
  mirror: ["Mirror", "W", "M12 3v18M4 17V7l5 4zM20 17V7l-5 4z"],
  rotate: ["Rotate", "T", "M19 9a8 8 0 1 0 .5 7M19 4v5h-5"],
  scale: ["Scale", "S", "M5 5h14v14H5zM5 13h6v6M13 11l5-5m-5 0h5v5"],
  trim: ["Trim", "I", "M4 18l11-11m-8 2 2 2m3 3 2 2m3-3V6h-6m-5 9 2 2"],
  break: ["Break", "K", "M4 12h5m6 0h5M9 8l3 3m0 2 3 3"],
  breakatpoint: ["Break at Point", "Q", "M4 12h16m-8-5v10"],
  extend: ["Extend", "E", "M4 12h15m-5-4 4 4-4 4M20 5v14"],
  join: ["Join", "J", "M4 16l8-8 2 2m-4 4 2 2 8-8m-4 4-8-8"],
  offset: ["Offset", "F", "M4 16l10-10M9 20l10-10m-2-4h4v4"],
  fillet: ["Fillet", "G", "M5 19h5a9 9 0 0 0 9-9V5M4 19h1m14-15v1"],
  chamfer: ["Chamfer", "B", "M5 19h7l7-7V5"],
  revolve: ["Revolve", "", "M12 2v20M12 6h6v12h-6M7 9c-4 2-4 5 0 7m0 0-3-.5m3 .5-1-3"],
  pan: ["Pan", "H", "M7 12V7a1.5 1.5 0 0 1 3 0v3-6a1.5 1.5 0 0 1 3 0v6-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 4-3 7-7 7h-1l-6-6a1.5 1.5 0 0 1 2-2l2 1"],
} as const;
type Tool = keyof typeof toolDefinitions;
const isEllipseTool = (value: string): value is "ellipse" | "ellipticalarc" => value === "ellipse" || value === "ellipticalarc";
const isBreakTool = (value: string): value is "break" | "breakatpoint" => value === "break" || value === "breakatpoint";
const isEdgeTool = (value: string): value is "trim" | "extend" => value === "trim" || value === "extend";
const isCornerTool = (value: string): value is "fillet" | "chamfer" => value === "fillet" || value === "chamfer";
type CornerOperand = Readonly<{ id: string; pick: CornerPick }>;

const history = new History();
let savedDocument = history.document;
let generation = 0;
let openJob: AbortController | undefined;
let saving = false;
let tool: Tool = "select";
let selected = new Set<string>();
let points: Point[] = [];
let polylineDraft: { path: PolylineDraft; serial: number } | undefined;
let circleDraftRevision: number | undefined;
let rectangleDraftRevision: number | undefined;
let arcDraftRevision: number | undefined;
type TangentOperand = Readonly<{ id: string; pick: Point }>;
let tangentPicks: readonly TangentOperand[] = [];
let tangentTriplePreview: ReturnType<typeof threeTangentCircle> | undefined;
let dimensionPointDraftRevision: number | undefined;
type OffsetPosition = Readonly<{ sourceId?: string; choices?: readonly string[]; revision: number }>;
type OffsetDraft = { position: OffsetPosition; prior: OffsetPosition[]; serial: number };
let offsetDraft: OffsetDraft | undefined;
let dimensionSeries: LinearDimensionSeries | undefined;
function seriesMode(): DimensionSeriesMode | undefined {
  const mode = dimensionMode.value;
  return tool === "dimension" && (mode === "baseline" || mode === "continued") ? mode : undefined;
}

function chooseSeriesEndpoint(value: string): DimensionSeriesEndpoint {
  if (value !== "first" && value !== "second") throw new Error("Choose the first or second source extension origin.");
  return value;
}

function chooseSeriesProperties(value: string): DimensionSeriesProperties {
  if (value !== "inherit" && value !== "current") throw new Error("Choose properties inherit or current.");
  return value;
}

function chooseSeriesSide(value: string): DimensionSeriesSide {
  if (value !== "auto" && value !== "positive" && value !== "negative") throw new Error("Choose side auto, positive or negative.");
  return value;
}

function defaultBaselineSpacing(): string {
  const unit = history.document.units;
  const millimetres = unit === "in" || unit === "ft" ? 0.38*unitMillimetres.in : 3.75;
  return String(Number((millimetres/unitMillimetres[unit]).toPrecision(8)));
}
type CurvedDimensionPick = Readonly<{ id: string; index?: number; source: RadialSource; center: Point }>;
type ArcLengthPick = ReturnType<typeof arcLengthParameterAtPick>;
let curveDimensionDraft: (CurvedDimensionPick & {revision:number;arcPicks?:readonly ArcLengthPick[]}) | undefined;

function needsArcLengthPoint(): boolean {
  return dimensionMode.value === "arc-length" && arcLengthPartial.checked && (curveDimensionDraft?.arcPicks?.length ?? 0) < 2;
}

function parseArcLengthSymbol(value: string): ArcLengthSymbol {
  if (value !== "before" && value !== "above" && value !== "none") throw new Error("Choose symbol before, above or none.");
  return value;
}
type PickedLine = Readonly<{id:string;index?:number;segment:AngularLinePair["first"]}>;
type AngularPickDraft =
  | Readonly<{kind:"circle";revision:number;id:string;source:Omit<AngularCircleSource,"second">;second?:Point}>
  | Readonly<{kind:"lines";revision:number;first:PickedLine;pair?:Readonly<{second:PickedLine;source:AngularLinePair;vertex:Point}>}>;
let angularPickDraft: AngularPickDraft | undefined;

function angularPickAnchor(): Point | undefined {
  return angularPickDraft?.kind === "circle" ? angularPickDraft.source.center : angularPickDraft?.pair?.vertex;
}
function radialMode(): RadialMode | undefined {
  const mode = dimensionMode.value;
  return mode === "radius" || mode === "diameter" ? mode : undefined;
}
let cornerFirst: CornerOperand | undefined;
let breakDraft: { id: string; serial: number; first?: { pick: Point; projected: Point }; replaceFirst?: boolean } | undefined;
let lineRevisions: number[] = [];
type ContinuationTool = "line" | "arc";
type ContinuationDraft = Readonly<{ tool: ContinuationTool; serial: number; frame: ReturnType<typeof continuationFrame> }>;
let continuationDraft: ContinuationDraft | undefined;
let textAnchor: Point | undefined;
let cursor: Point | undefined;
let snapMarker: SnapCandidate | undefined;
let width = 0;
let height = 0;
let scale = 4;
let center: Point = { x: 15, y: 12 };
let panStart: { pointer: number; x: number; y: number; center: Point } | undefined;
let selectionDrag: {
  pointer: number; startX: number; startY: number; anchor: Point; position: Point;
  mode: RegionSelectionMode; moved: boolean; toggle: boolean; hitId?: string;
} | undefined;
const selectionThreshold = 5;
let spaceHeld = false;
let gridSpacing = 10;
let nextId = 1;
const toolButtons = new Map<Tool, HTMLButtonElement>();

function id(kind: "entity" | "layer" | "block" | "solid") {
  const { entities, layers, blocks, solids } = history.document;
  // Entities and solids share one ID space so a command can name either without ambiguity.
  const occupied: readonly { id: string }[] = kind === "layer" ? layers : kind === "block" ? blocks : [...entities, ...solids];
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

function cornerInstructions(kind: "fillet" | "chamfer") {
  const label = kind === "fillet" ? "Fillet" : "Chamfer";
  if (cornerScope.value === "vertex") return kind === "fillet"
    ? "Fillet · Pick a straight corner, or an arc between two straight segments."
    : "Chamfer · Pick a polyline vertex where two straight segments meet.";
  if (cornerScope.value === "all") return `${label} · Pick a polyline to apply the settings to all eligible corners.`;
  if (cornerFirst) return `${label} · Pick the part of the second line to retain.`;
  const size = kind === "fillet" ? "a radius" : "the two distances";
  return `${label} · Enter ${size} and pick the part of the first line to retain.`;
}

function ellipseInstructions(label: string, count: number) {
  if (!count) return `${label} · Specify center.`;
  if (count === 1) return `${label} · Specify the major-axis endpoint.`;
  return `${label} · Specify the minor radius.`;
}

function instructions() {
  const series = seriesMode();
  if (series) {
    const label = series === "baseline" ? "Baseline" : "Continued";
    return dimensionSeries?.active
      ? `${label} · Pick the next extension origin from ${formatPoint(dimensionSeries.anchor)}.`
      : `${label} · Choose First or Second, then pick a visible linear dimension.`;
  }
  if (continuationDraft) return continuationInstructions(continuationDraft);
  const count = points.length;
  return {
    select: "Click to select. Drag right for Window or left for Crossing. Hold Shift to toggle matches.",
    line: count > 1 ? `Line · ${count - 1} ${count === 2 ? "segment" : "segments"}. Add a point, press Enter to finish, or use “undo”${count > 2 ? " or “close”" : ""}.`
      : count ? "Line · Specify the first endpoint." : "Line · Specify start point or continue the latest path.",
    spline: splineInstructions(),
    convertpolyline: conversionDraft ? "Convert to Polyline · Preview or apply the conversion." : "Convert to Polyline · Pick a visible line, arc or spline.",
    splinedit: splineEditInstructions(),
    ellipse: ellipseInstructions("Ellipse", count),
    ellipticalarc: ellipseInstructions("Elliptical Arc", count),
    arc: arcInstructions(count),
    rectangle: !count ? "Rectangle · Specify first corner." : rectangleMode.value === "corners"
      ? "Rectangle · Specify the opposite corner." : "Rectangle · Pick a placement quadrant away from the local axes.",
    text: "Text · Specify the left end of the baseline.",
    dimension: dimensionMode.value === "ordinate" ? [
      "Ordinate · Specify the datum origin.","Ordinate · Specify a point along datum +X.",
      "Ordinate · Specify the feature point.","Ordinate · Specify the leader endpoint.",
    ][count] : dimensionMode.value === "jogged-radius"
      ? (!curveDimensionDraft ? "Jogged Radius · Pick a circle, arc or curved polyline segment." : [
        "Jogged Radius · Specify the display origin.",
        "Jogged Radius · Specify the dimension direction and label placement.",
        "Jogged Radius · Pick the jog location.",
      ][count])
      : dimensionMode.value === "arc-length"
      ? (!curveDimensionDraft ? "Arc Length · Pick a visible arc or curved polyline segment." : needsArcLengthPoint()
        ? (curveDimensionDraft.arcPicks?.length ? "Arc Length · Pick a different point on the chosen arc." : "Arc Length · Pick the first point on the chosen arc.")
        : "Arc Length · Specify the concentric dimension arc radius.")
      : dimensionMode.value === "angular-points" ? [
      "Angular · Specify the vertex.","Angular · Specify the first ray point.","Angular · Specify the second ray point.",
      "Angular · Specify the arc radius and sector with an interior point.",
    ][count] : dimensionMode.value === "angular-circle"
      ? (angularPickDraft?.kind !== "circle" ? "Angular · Pick the first ray on a visible circle." : angularPickDraft.second
        ? "Angular · Specify the arc radius and sector with an interior point." : "Angular · Specify the second endpoint.")
      : dimensionMode.value === "angular-lines"
      ? (angularPickDraft?.kind !== "lines" ? "Angular · Pick the first straight edge." : angularPickDraft.pair
        ? "Angular · Specify the arc radius and quadrant with an interior point." : "Angular · Pick a different straight edge.")
      : dimensionMode.value === "angular-arc"
      ? (curveDimensionDraft ? "Angular · Specify the arc radius and sector with an interior point." : "Angular · Pick a visible arc or curved polyline segment.")
      : radialMode() ? (curveDimensionDraft ? "Dimension · Specify the label placement." : "Dimension · Pick a visible circle, arc or curved polyline segment.") : count === 2 ? "Dimension · Specify the dimension line position." : count
      ? "Dimension · Specify the second extension origin."
      : "Dimension · Choose an orientation and specify the first extension origin.",
    circle: circleInstructions(count),
    polyline: polylineInstructions(),
    move: !selected.size ? "Move · Select geometry first." : count ? "Move · Specify destination." : "Move · Specify base point, or type “move dX,dY” in Command.",
    copy: !selected.size ? "Copy · Select geometry first." : count ? "Copy · Specify destination." : "Copy · Specify base point, or type “copy dX,dY” in Command.",
    mirror: !selected.size ? "Mirror · Select geometry first." : count
      ? "Mirror · Specify the second point of the axis." : "Mirror · Specify the first point of the axis.",
    revolve: selected.size !== 1 ? "Revolve · Select one circle or closed polyline first." : count
      ? "Revolve · Specify the second point of the axis."
      : "Revolve · Specify the first point of the axis. The solid opens as a preview; Add to drawing stores it.",
    rotate: !selected.size ? "Rotate · Select geometry first." : count ? "Rotate · Enter degrees counterclockwise, or pick a direction from +X." : "Rotate · Specify base point.",
    scale: !selected.size ? "Scale · Select geometry first." : count ? "Scale · Enter a positive scale factor." : "Scale · Specify base point.",
    trim: selected.size ? `Trim · ${selected.size} selected boundaries. Pick the target interval to remove. Polyline cuts follow the centerline.` : "Trim · Select visible boundaries before choosing Trim.",
    extend: selected.size ? `Extend · ${selected.size} selected boundaries. Pick near the target endpoint to extend its centerline.` : "Extend · Select visible boundaries before choosing Extend.",
    break: breakDraft?.replaceFirst ? "Break · Pick a new first point." : breakDraft
      ? "Break · Pick the second point, or choose Use new first point."
      : "Break · Pick the object at the first break point. Polyline cuts project to the centerline.",
    breakatpoint: breakDraft ? "Break at Point · Specify the cut point. Polyline cuts project to the centerline."
      : "Break at Point · Pick an open line, arc, polyline, elliptical arc or spline.",
    join: joinClose.checked ? "Join Close · Pick an arc or elliptical arc to complete its curve." : selected.size
      ? "Join · Pick the source to keep, or choose Join selected groups."
      : "Join · Select the objects to join, then choose Join and pick the source to keep.",
    offset: offsetInstructions(),
    fillet: cornerInstructions("fillet"),
    chamfer: cornerInstructions("chamfer"),
    pan: "Pan · Drag to move the view.",
  }[tool];
}

function clearPointerPreview() {
  cursor = undefined;
  snapMarker = undefined;
  html("snap-readout").textContent = "";
}

function circleInstructions(count: number): string {
  switch (circleMode()) {
    case "radius": return count ? "Circle · Specify radius or a point on the circle." : "Circle · Specify center.";
    case "diameter": return count ? "Circle · Specify diameter or a diameter distance point." : "Circle · Specify center.";
    case "ttr": return tangentPicks.length === 2
      ? "Tangent Circle · Enter the radius and create, or repick the second source."
      : `Tangent Circle · Pick the ${tangentPicks.length ? "second" : "first"} line or circle. Lines extend beyond their endpoints.`;
    case "ttt": return tangentPicks.length === 3
      ? "Tangent Circle · Create the previewed circle, or repick the third source."
      : `Tangent Circle · Pick the ${["first", "second", "third"][tangentPicks.length]} line or circle. Lines extend beyond their endpoints.`;
    case "2p": return count ? "Circle · Specify opposite diameter endpoint." : "Circle · Specify first diameter endpoint.";
    case "3p": return ["Circle · Specify first circumference point.", "Circle · Specify second circumference point.",
      "Circle · Specify third circumference point."][count];
  }
}

function arcInstructions(count: number) {
  const mode = arcMode();
  if (mode === "3p") return ["Arc · Specify start point.", "Arc · Specify a point on the arc.", "Arc · Specify end point."][count];
  if (!count) return endpointArcMode() ? "Arc · Specify start point or continue the latest path." : "Arc · Specify center or continue the latest path.";
  if (count === 1) return endpointArcMode() ? "Arc · Specify end point." : "Arc · Specify start point.";
  if (numericArcMode()) return `Arc · Enter ${arcValuePrompt()}, then choose Create arc.`;
  return `Arc · Specify end direction. The arc sweeps ${arcClockwise.checked ? "clockwise" : "counterclockwise"}.`;
}

function resetDraft() {
  points = [];
  splineDraftSerial = undefined;
  splineEditDraft = undefined;
  conversionDraft = undefined;
  splinePreview = undefined;
  if (polylineDraft) coordinateInput.value = "";
  polylineDraft = undefined;
  showPolylineWidths(zeroPolylineWidth);
  circleDraftRevision = undefined;
  rectangleDraftRevision = undefined;
  arcDraftRevision = undefined;
  tangentPicks = [];
  tangentTriplePreview = undefined;
  dimensionPointDraftRevision = undefined;
  dimensionSeries = undefined;
  offsetDraft = undefined;
  curveDimensionDraft = undefined;
  angularPickDraft = undefined;
  cornerFirst = undefined;
  breakDraft = undefined;
  lineRevisions = [];
  continuationDraft = undefined;
  clearPointerPreview();
}

function setTool(next: Tool, announce = true) {
  cancelSelectionDrag();
  tool = next;
  resetDraft();
  canvas.dataset.tool = tool;
  continueLatest.hidden = tool !== "line" && tool !== "arc" && tool !== "polyline";
  continueLatest.textContent = tool === "polyline" ? "Use latest endpoint" : "Continue latest";
  coordinateForm.hidden = tool === "select" || tool === "pan" || isEdgeTool(tool) || isCornerTool(tool) || isBreakTool(tool) || tool === "offset" || tool === "join" || tool === "convertpolyline";
  html("corner-settings").hidden = !isCornerTool(tool);
  html("fillet-settings").hidden = tool !== "fillet";
  html("chamfer-settings").hidden = tool !== "chamfer";
  html("circle-settings").hidden = tool !== "circle";
  html("polyline-settings").hidden = tool !== "polyline";
  updateSplineControls();
  if (tool === "splinedit" && selected.size === 1) {
    const item = history.document.entities.find(entity => selected.has(entity.id));
    if (item?.kind === "spline") selectSplineEditSource(item);
  }
  updateSplineEditControls();
  if (tool === "convertpolyline" && selected.size === 1) {
    const item = history.document.entities.find(entity => selected.has(entity.id));
    if (item?.kind === "line" || item?.kind === "arc" || item?.kind === "spline") stagePolylineConversion(item.id);
  }
  updateConversionControls();
  updateRectangleControls();
  updateArcControls();
  html("ellipticalarc-settings").hidden = tool !== "ellipticalarc";
  html("mirror-settings").hidden = tool !== "mirror";
  if (tool === "mirror") mirrorErase.checked = false;
  html("revolve-settings").hidden = tool !== "revolve";
  html("break-settings").hidden = tool !== "break";
  html("join-settings").hidden = tool !== "join";
  html("offset-settings").hidden = tool !== "offset";
  updateOffsetControls();
  html("dimension-settings").hidden = tool !== "dimension";
  if (tool === "dimension") {
    dimensionHeight.value = defaultCapHeight();
    dimensionArcExtension.checked = true;
    dimensionArcGap.value = "0";
    joggedAngle.value = String(defaultJogAngle);
    seriesSpacing.value = defaultBaselineSpacing();
  }
  coordinateInput.value = "";
  updateCoordinatePlaceholder();
  for (const [key, button] of toolButtons) button.setAttribute("aria-pressed", String(key === tool));
  if (announce) message(instructions());
  renderViewport();
}

function updateCoordinatePlaceholder() {
  if (continuationDraft) {
    coordinateInput.placeholder = continuationDraft.tool === "line" && continuationDraft.frame.kind === "arc"
      ? "positive tangent length" : "x,y or @dx,dy";
    return;
  }
  if (tool === "polyline" && polylineDraft) {
    coordinateInput.placeholder = polylineMode.value === "line" && polylineDraft.path.hasSegment
      ? "x,y, @dx,dy or tangent length" : "x,y or @dx,dy";
    return;
  }
  const toolInput: Partial<Record<Tool, string>> = { rotate: "degrees or point", scale: "factor" };
  if (tool === "circle" && circleSizeMode()) toolInput.circle = `${circleMode()} or point`;
  if (tool === "arc" && numericArcMode() && points.length === 2) {
    toolInput.arc = arcValuePrompt();
  }
  if (tangentMode()) {
    coordinateInput.placeholder = tangentPicks.length < tangentOperandCount() ? "pick a line or circle"
      : circleMode() === "ttr" ? "tangent radius" : "use Create circle";
    return;
  }
  coordinateInput.placeholder = isEllipseTool(tool) && points.length === 2 ? "minor radius or point" :
    points.length || dimensionSeries?.active ? toolInput[tool] ?? "x,y or @dx,dy" : "x,y or distance<angle";
}

function addShapeCommand(shape: Shape): Extract<CadCommand, { type: "add" }> {
  return { type: "add", entity: { ...shape, id: id("entity"), layerId: history.document.activeLayerId } };
}

type CommandInput = CadCommand | readonly CadCommand[];
type DocumentCommands = CommandInput | (() => CommandInput);

function reserveDocumentIds<T>(operation: () => T): T {
  const idCheckpoint = nextId;
  const serial = history.changeSerial;
  try {
    return operation();
  } finally {
    // Only a committed drawing change owns its reservations. Draft-local
    // allocations use their own lifecycle and do not enter this boundary.
    if (history.changeSerial === serial) nextId = idCheckpoint;
  }
}

function commitCommands(commands: DocumentCommands): boolean {
  return reserveDocumentIds(() => history.execute(typeof commands === "function" ? commands() : commands));
}

function publishDocumentChange() {
  const resetCorner = cornerFirst !== undefined;
  cornerFirst = undefined;
  render();
  if (resetCorner) message(instructions());
}

function appendAuthoredShapes(shapes: readonly Shape[], clockwise = false, publish = true) {
  let lastId: string | undefined;
  const changed = commitCommands(() => shapes.map(shape => {
    const command = addShapeCommand(shape);
    lastId = command.entity.id;
    return command;
  }));
  if (!changed) return;
  authoredContinuation.record(history.document.entities.find(entity => entity.id === lastId), clockwise);
  if (publish) publishDocumentChange();
}

function appendShape(shape: Shape, clockwise = false) {
  appendAuthoredShapes([shape], clockwise);
}

function execute(command: DocumentCommands, afterCommit?: () => void): boolean {
  const changed = commitCommands(command);
  if (changed) {
    afterCommit?.();
    publishDocumentChange();
  }
  return changed;
}

function undoOrRedo(which: "undo" | "redo") {
  if (which === "undo" && tool === "line" && points.length && !continuationDraft) {
    undoLineSegment();
    return;
  }
  if (history[which]()) {
    authoredContinuation.clear();
    if (tool === "offset") setTool("select", false);
    else {
      resetDraft();
      updateCoordinatePlaceholder();
    }
    render();
    message(which === "undo" ? "Change undone." : "Change redone.");
  }
}

const toScreen = (p: Point): Point => ({ x: width / 2 + (p.x - center.x) * scale, y: height / 2 - (p.y - center.y) * scale });
const toModel = (x: number, y: number): Point => ({ x: center.x + (x - width / 2) / scale, y: center.y - (y - height / 2) / scale });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function projectPrimitive(shape: OutlinePrimitive): SVGElement | undefined {
  if (shape.kind === "spline") {
    const path = svgSplinePath(shape, toScreen, 0.25);
    return path ? svg("path", { d: path }) : undefined;
  }
  if (shape.kind === "ellipse") {
    const path = svgEllipsePath(shape, toScreen, scale);
    return path ? svg("path", { d: path }) : undefined;
  }
  if (shape.kind === "circle") {
    const p = toScreen(shape.center);
    const r = shape.radius * scale;
    if (![p.x, p.y, r].every(Number.isFinite)) return;
    return svg("circle", { cx: p.x, cy: p.y, r });
  }
  if (shape.kind === "arc") {
    const start = toScreen(shape.start);
    const end = toScreen(shape.end);
    const radius = shape.radius * scale;
    if (![start.x, start.y, end.x, end.y, radius].every(Number.isFinite) || radius <= 0) return;
    return svg("path", { d: svgArcPath(start, end, radius, shape.sweepAngle) });
  }
  if (shape.kind === "curve-path") {
    const path = svgCurvePath(shape, toScreen, scale);
    return path ? svg("path", { d: path }) : undefined;
  }
  if (shape.kind === "width-ink") {
    const path = svgWidthInkPath(shape.patches, toScreen);
    return path ? svg("path", { d: path, "fill-rule": "nonzero", "data-filled": "", "data-width-ink": "" }) : undefined;
  }
  if (shape.kind === "glyphs") {
    const path = projectTextPaths(shape.paths, toScreen);
    return path ? svg("path", { d: path, "data-filled": "" }) : undefined;
  }
  const positions = shape.points.map(toScreen);
  if (!positions.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) return;
  const node = svg(shape.closed ? "polygon" : "polyline", { points: positions.map(p => `${p.x},${p.y}`).join(" ") });
  if (shape.filled) node.setAttribute("data-filled", "");
  return node;
}

function geometry(item: Shape): SVGElement | undefined {
  const nodes: SVGElement[] = [];
  for (const primitive of shapeOutline(item)) {
    const node = projectPrimitive(primitive);
    if (!node) return;
    nodes.push(node);
  }
  if (nodes.length === 1) return nodes[0];
  const group = svg("g");
  group.append(...nodes);
  return group;
}

function renderViewport() {
  const layers = new Map(history.document.layers.map(item => [item.id, item]));
  const visible = visibleProjectedEntities(history.document);
  const visibleDefinitions = new Map(history.document.blocks.map(block => [block.id, block.name]));
  const fragment = document.createDocumentFragment();
  for (const { owner: item, members } of visible) {
    const group = svg("g", { "data-testid": `entity-${item.id}`, "data-entity-id": item.id, "data-kind": item.kind });
    const pendingCorner = cornerFirst?.id === item.id && isCornerTool(tool);
    const pendingBreak = isBreakTool(tool) && breakDraft?.id === item.id;
    const tangentOperand = tangentMode() ? tangentPicks.findIndex(pick => pick.id === item.id) : -1;
    if (tangentOperand >= 0) group.dataset.circleTangentOperand = String(tangentOperand + 1);
    const pendingCurve = tool === "dimension" && curveDimensionDraft?.id === item.id ? curveDimensionDraft.source.kind : undefined;
    if (pendingCurve) group.dataset.dimensionSource = pendingCurve;
    const pendingSeries = dimensionSeries?.active && dimensionSeries.sourceId === item.id;
    if (pendingSeries) group.dataset.dimensionSource = "linear-series";
    if (tool === "dimension" && angularPickDraft?.kind === "circle" && angularPickDraft.id === item.id) {
      group.dataset.dimensionSource = "circle";
    }
    if (pendingCorner) group.dataset.cornerOperand = "first";
    if (pendingBreak) group.dataset.breakTarget = "true";
    if (item.kind === "text") group.setAttribute("aria-label", item.text);
    if (item.kind === "dimension") group.setAttribute("aria-label", `Dimension ${dimensionLayout(item).label.text}`);
    if (item.kind === "insert") group.setAttribute("aria-label", `Block ${visibleDefinitions.get(item.blockId)}`);
    for (const { entity: member } of members) {
      const shape = geometry(member);
      if (!shape) continue;
      const layer = layers.get(member.layerId)!;
      const hit = shape.cloneNode(true) as SVGElement;
      shape.setAttribute("class", `geometry${selected.has(item.id) ? " selected" : ""}${pendingCorner || pendingBreak || pendingSeries || tangentOperand >= 0 || (pendingCurve && pendingCurve !== "polyline-arc") ? " pending-corner" : ""}`);
      shape.setAttribute("stroke", layer.color);
      shape.style.color = layer.color;
      hit.setAttribute("class", "hit-target");
      if (item.kind === "insert") {
        const leaf = svg("g", { "data-block-member-id": member.id, "data-effective-layer-id": member.layerId });
        leaf.append(shape, hit);
        group.append(leaf);
      } else group.append(shape, hit);
    }
    if (item.kind === "polyline" && tool === "fillet" && cornerScope.value === "vertex") {
      const segments = polylineSegments(item);
      for (const [index, segment] of segments.entries()) {
        if (segment.kind !== "arc" || !isRoundedPolylineCorner(segments, index, item.vertices.length)) continue;
        const hitArc = projectPrimitive({ kind: "curve-path", segments: [segment], closed: false });
        if (!hitArc) continue;
        hitArc.setAttribute("class", "hit-target");
        hitArc.dataset.roundedCornerVertex = String(index + 1);
        group.append(hitArc);
      }
    }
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
  renderSelectionRegion();
}

function renderPreview() {
  const preview = document.querySelector("#preview")!;
  preview.replaceChildren();
  const first = points[0];
  let draft: Shape | undefined;
  if (first && cursor) {
    if (tool === "line") draft = { kind: "line", start: points.at(-1)!, end: cursor };
    if (tool === "move" || tool === "copy" || tool === "rotate" || tool === "mirror" || tool === "revolve" || (tool === "dimension" && points.length === 1)) draft = { kind: "line", start: first, end: cursor };
    if (tool === "rectangle") {
      try { draft = rectangleAtPoint(first, cursor).polyline; }
      catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
        // The cursor or an in-progress settings edit can be invalid.
      }
    }
    if (tool === "arc" && !points[1] && !samePoint(first, cursor)) {
      draft = { kind: "line", start: first, end: cursor };
    }
    if (tool === "circle") {
      try {
        draft = circleMode() === "3p" && !points[1]
          ? { kind: "line", start: first, end: cursor }
          : circleAtPoint(cursor);
      } catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
        // An unfinished cursor preview can lie outside the construction domain.
      }
    }
    if (isEllipseTool(tool)) {
      const major = points[1];
      if (!major) draft = { kind: "line", start: first, end: cursor };
      else {
        try { draft = ellipseFromAxis(first, major, distance(first, cursor), activeEllipseParameters()); }
        catch { /* An unfinished cursor preview can be outside the allowed axis or parameter range. */ }
      }
    }
  }
  if (tool === "polyline" && polylineDraft) {
    const { path } = polylineDraft;
    if (path.hasSegment) draft = path.preview();
    const input = coordinateInput.value.trim();
    const length = polylineMode.value === "line" && path.hasSegment && document.activeElement === coordinateInput &&
      input && !isPointToken(input) ? previewPolylineNumber(input) : undefined;
    const pendingKind = polylinePendingKind();
    let candidate: DraftSegment | undefined;
    if (length !== undefined) candidate = { kind: "length", length };
    else if (cursor && (!pendingKind || path.pendingPick?.kind === pendingKind)) {
      const parameters = previewPolylineParameters();
      if (parameters) candidate = polylineSegmentAtPick(cursor, path, parameters);
    }
    const widths = previewPolylineWidths();
    if (candidate && widths) {
      try { draft = path.preview(candidate, widths); }
      catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
      }
    }
    const pending = path.pendingPick;
    const markers = [[path.start, "polyline-start"], [pending?.point, `polyline-${pending?.kind}`]] as const;
    for (const [point, testId] of markers) {
      if (!point) continue;
      const position = toScreen(point);
      if (Number.isFinite(position.x) && Number.isFinite(position.y)) {
        preview.append(svg("circle", { cx: position.x, cy: position.y, r: testId === "polyline-start" ? 4 : 6,
          class: "break-indicator", "data-testid": testId }));
      }
    }
  }
  if (continuationDraft) {
    const { frame, tool: continuedTool } = continuationDraft;
    const marker = toScreen(frame.point);
    if (Number.isFinite(marker.x) && Number.isFinite(marker.y)) {
      preview.append(svg("circle", { cx: marker.x, cy: marker.y, r: 5, class: "break-indicator",
        "data-testid": "continuation-anchor" }));
    }
    if (continuedTool === "arc" || frame.kind === "arc") {
      previewDirectedGuide(preview, frame.point, unitDirection(frame.tangent), "continuation-tangent-guide");
    }
    try {
      if (continuedTool === "arc" && cursor) draft = tangentArcFromVector(frame.point, cursor, frame.tangent).arc;
      else if (continuedTool === "line" && frame.kind === "arc" && coordinateInput.value.trim()) {
        draft = tangentLineFromVector(frame.point, frame.tangent, numericDraftField(coordinateInput));
      }
    } catch (error) {
      if (!(error instanceof GeometryDomainError)) throw error;
      // A cursor or unfinished scalar can lie outside the construction domain.
    }
  }
  if (tool === "arc" && !continuationDraft) {
    arcCreate.disabled = points.length !== 2;
    for (const [index, pick] of points.entries()) {
      const marker = toScreen(pick);
      if (Number.isFinite(marker.x) && Number.isFinite(marker.y)) {
        preview.append(svg("circle", { cx: marker.x, cy: marker.y, r: 5, class: "break-indicator",
          "data-testid": "arc-pick-marker", "data-arc-pick": index + 1 }));
      }
    }
    if (first && points[1]) {
      try {
        if (numericArcMode()) {
          const construction = arcAtValue(numericDraftField(arcValue));
          draft = construction.arc;
          if (arcMode() === "tangent") previewTangentHeading(preview, construction);
        } else if (cursor) draft = arcAtPoint(cursor).arc;
      } catch (error) {
        if (!(error instanceof GeometryDomainError)) throw error;
        // A partially entered value or provisional point need not define an arc.
      }
    }
  }
  if (tool === "rectangle" && first) {
    const marker = toScreen(first);
    if (Number.isFinite(marker.x) && Number.isFinite(marker.y)) {
      preview.append(svg("circle", { cx: marker.x, cy: marker.y, r: 5, class: "break-indicator",
        "data-testid": "rectangle-first-corner" }));
    }
  }
  const tangent = tangentMode();
  html("circle-tangent-settings").hidden = !tangent;
  tangentRadius.parentElement!.hidden = circleMode() !== "ttr";
  const tangentReady = tangent && tangentPicks.length === tangentOperandCount();
  tangentCreate.disabled = !tangentReady;
  if (tangentReady) {
    try {
      const construction = circleMode() === "ttt" ? tangentTriplePreview : solveTangentPicks(tangentRadius.value);
      draft = construction?.circle;
      for (const contact of construction?.contacts ?? []) {
        const p = toScreen(contact);
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
          preview.append(svg("circle", { cx: p.x, cy: p.y, r: 5, class: "break-indicator",
            "data-testid": "circle-tangent-contact" }));
        }
      }
    } catch (error) {
      if (!(error instanceof GeometryDomainError) && !(error instanceof TangentRadiusInputError)) throw error;
      // Intermediate field values and unsolved radius choices have no preview.
    }
  }
  const radial = tool === "dimension" ? curveDimensionDraft : undefined;
  const anchor = tool === "dimension" ? radial?.center ?? angularPickAnchor() : undefined;
  if (anchor && cursor && !samePoint(anchor,cursor)) draft = {kind:"line",start:anchor,end:cursor};
  const jogged = tool === "dimension" && dimensionMode.value === "jogged-radius";
  html("jogged-radius-settings").hidden = !jogged;
  html("dimension-arc-settings").hidden = (!radialMode() && !jogged) || !radial || radial.source.kind === "circle";
  html("dimension-ordinate-settings").hidden = tool !== "dimension" || dimensionMode.value !== "ordinate";
  const series = seriesMode();
  html("dimension-series-settings").hidden = !series;
  html("dimension-baseline-settings").hidden = series !== "baseline";
  dimensionHeight.parentElement!.hidden = Boolean(series && seriesProperties.value === "inherit");
  seriesUndo.disabled = !dimensionSeries?.canUndo;
  seriesReselect.disabled = !dimensionSeries?.active;
  html("arc-length-settings").hidden = tool !== "dimension" || dimensionMode.value !== "arc-length";
  if (series && dimensionSeries?.active) {
    const mark = toScreen(dimensionSeries.anchor);
    if (Number.isFinite(mark.x) && Number.isFinite(mark.y)) preview.append(svg("circle",{
      cx:mark.x,cy:mark.y,r:5,class:"break-indicator","data-testid":"dimension-series-anchor",
      "data-endpoint":dimensionSeries.endpoint,
    }));
  }

  if (jogged) {
    for (const point of points) {
      const marker = toScreen(point);
      if (Number.isFinite(marker.x) && Number.isFinite(marker.y)) preview.append(svg("circle",{
        cx:marker.x,cy:marker.y,r:4,class:"break-indicator","data-testid":"jogged-radius-marker",
      }));
    }
  }
  if (tool === "dimension" && dimensionMode.value === "arc-length") {
    for (const {point} of curveDimensionDraft?.arcPicks ?? []) {
      const marker = toScreen(point);
      if (Number.isFinite(marker.x) && Number.isFinite(marker.y)) preview.append(svg("circle",{
        cx:marker.x,cy:marker.y,r:4,class:"break-indicator","data-testid":"arc-length-partial-marker",
      }));
    }
  }
  if (tool === "dimension" && dimensionMode.value === "ordinate" && first) {
    const [,xAxis,feature] = points;
    if (xAxis) {
      const datumHeading = geometry({kind:"line",start:first,end:xAxis});
      if (datumHeading) {
        datumHeading.setAttribute("class","preview-geometry");
        datumHeading.setAttribute("data-testid","ordinate-datum-preview");
        preview.append(datumHeading);
      }
    }
    const anchor = feature ?? (!xAxis ? first : undefined);
    if (anchor && cursor && !samePoint(anchor,cursor)) draft = {kind:"line",start:anchor,end:cursor};
  }
  if (tool === "dimension" && dimensionMode.value === "angular-points" && first) {
    for (const endpoint of points.slice(1)) {
      const ray = geometry({kind:"line",start:first,end:endpoint});
      if (ray) {
        ray.setAttribute("class","preview-geometry");
        preview.append(ray);
      }
    }
    if (points.length < 3 && cursor && !samePoint(first,cursor)) {
      draft = {kind:"line",start:first,end:cursor};
    }
  }
  if (radial?.source.kind === "polyline-arc") {
    const {start,end,bulge} = radial.source;
    const picked = geometry({kind:"polyline",closed:false,vertices:[{point:start,bulge},{point:end,bulge:0}]});
    if (picked) {
      picked.setAttribute("class","preview-geometry");
      picked.setAttribute("data-testid","radial-segment-preview");
      preview.append(picked);
    }
  }
  if (tool === "dimension" && angularPickDraft?.kind === "circle") {
    const {source,second} = angularPickDraft;
    for (const endpoint of [angularCircleRim(source),second]) {
      if (!endpoint) continue;
      const ray = geometry({kind:"line",start:source.center,end:endpoint});
      if (ray) {
        ray.setAttribute("class","preview-geometry");
        ray.setAttribute("data-testid","angular-circle-ray-preview");
        preview.append(ray);
      }
    }
  }
  if (tool === "dimension" && angularPickDraft?.kind === "lines") {
    const picks = [angularPickDraft.first,angularPickDraft.pair?.second];
    for (const pick of picks) {
      if (!pick) continue;
      const edge = geometry({kind:"line",...pick.segment});
      if (edge) {
        edge.setAttribute("class","preview-geometry");
        edge.setAttribute("data-testid","angular-line-preview");
        preview.append(edge);
      }
    }
  }
  if (tool === "spline") {
    const guide = points.map(toScreen);
    if (guide.length > 1) preview.append(svg("polyline", {
      points: guide.map(({ x, y }) => `${x},${y}`).join(" "), class: "preview-geometry", "data-testid": "spline-guide",
    }));
    const node = splinePreview && geometry(splinePreview);
    if (node) {
      node.setAttribute("class", "preview-geometry");
      node.setAttribute("data-testid", "spline-preview");
      preview.append(node);
    }
    for (const { x, y } of guide) preview.append(svg("circle", {
      cx: x, cy: y, r: 4, class: "break-indicator", "data-testid": "spline-draft-point",
    }));
  }
  if (tool === "splinedit") renderSplineEditPreview(preview);
  if (tool === "convertpolyline") for (const outline of conversionDraft?.prepared?.plan.polylines ?? []) {
    const node = geometry(outline);
    if (node) {
      node.setAttribute("class", "preview-geometry");
      node.setAttribute("data-testid", "convert-polyline-candidate");
      preview.append(node);
    }
  }
  const activeBreak = isBreakTool(tool) ? breakDraft : undefined;
  html<HTMLButtonElement>("break-first").disabled = !activeBreak?.first || activeBreak.replaceFirst === true;
  if (activeBreak?.first) {
    const target = toScreen(activeBreak.first.projected);
    if (Number.isFinite(target.x) && Number.isFinite(target.y)) preview.append(svg("circle", {
      cx: target.x, cy: target.y, r: 5, class: "break-indicator", "data-testid": "break-first-marker",
    }));
  }
  if (draft) {
    const node = geometry(draft);
    if (node) {
      node.setAttribute("class", "preview-geometry");
      if (tool === "circle") node.setAttribute("data-testid", "circle-preview");
      if (tool === "rectangle") node.setAttribute("data-testid", "rectangle-preview");
      if (tool === "polyline") node.setAttribute("data-testid", "polyline-preview");
      if (tool === "arc") node.setAttribute("data-testid", draft.kind === "arc" ? "arc-preview" : "arc-guide");
      if (tool === "line" && continuationDraft?.frame.kind === "arc") node.setAttribute("data-testid", "continuation-line-preview");
      if (tool === "mirror") node.setAttribute("data-testid", "mirror-axis-preview");
      if (tool === "revolve") node.setAttribute("data-testid", "revolve-axis-preview");
      preview.append(node);
    }
  }
  if (snapMarker) {
    const target = toScreen(snapMarker.point);
    preview.append(svg("rect", {
      x: target.x - 4, y: target.y - 4, width: 8, height: 8, class: "snap-indicator",
      "data-testid": "snap-marker", "data-snap-mode": snapMarker.mode,
    }));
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
  const pairs = new Map<string, string>([["Type", item.kind], ["Layer", layer.name], ["Entity ID", item.id]]);
  if (item.kind === "text" || item.kind === "dimension") pairs.set("Font", "Noto Sans Regular");
  if (item.kind === "dimension") {
    const dimension = dimensionLayout(item);
    pairs.set("Measurement", dimension.measurementUnit === "degrees" ? `${dimension.measurement}°` : `${dimension.measurement} ${history.document.units}`);
    pairs.set("Label", dimension.label.text);
    if (item.mode === "jogged-radius" && dimension.kind === "span" && dimension.jog) {
      pairs.set("True source center",formatPoint(dimension.jog.trueCenter));
      pairs.set("True rim",formatPoint(dimension.jog.rim));
      pairs.set("World display origin",formatPoint(dimension.jog.overrideCenter));
      pairs.set("World label placement",formatPoint(dimension.jog.placement));
      pairs.set("World jog pick",formatPoint(dimension.jog.jogPick));
      pairs.set("Projected jog midpoint",formatPoint(dimension.jog.midpoint));
    }
    if (item.mode === "arc-length") {
      pairs.set("Measured span",`${item.span.start}–${item.span.end}`);
      pairs.set("Arc symbol",item.symbol);
    }
    if (item.mode === "ordinate" && dimension.kind === "ordinate") {
      pairs.set("Signed ordinate",`${dimension.localFeature[item.axis]} ${history.document.units}`);
      pairs.set("World feature",formatPoint(dimension.leader[0]));
      pairs.set("World leader endpoint",formatPoint(dimension.leader.at(-1)!));
    }
    if ("source" in item) {
      const labels = {points:"Three points","polyline-arc":"Curved polyline segment",arc:"Arc",circle:"Circle",
        "circle-angle":"Circle rim and second endpoint","line-pair":"Two straight segments"};
      pairs.set("Source",labels[item.source.kind]);
      if (item.source.kind === "polyline-arc") {
        const source = radialSourceFrame(item.source);
        pairs.set("Derived center",formatPoint(source.center));
        pairs.set("Derived radius",`${source.radius} ${history.document.units}`);
      }
    }
  } else if (item.kind === "spline") {
    pairs.set("Spline source", item.fit ? "Authored fit" : "Control vertices");
    pairs.set("Degree", String(item.degree));
    if (item.exchange?.fitPoints.length) pairs.set("DXF fit points", String(item.exchange.fitPoints.length));
  } else if (item.kind === "polyline") {
    pairs.set("Vertex count", String(item.vertices.length));
  } else if (item.kind === "insert") {
    pairs.set("Definition", history.document.blocks.find(block => block.id === item.blockId)!.name);
    const group = projectedEntities(history.document).find(projected => projected.owner.id === item.id);
    const omitted = group?.insertions.filter(nested => nested.visible && !nested.representable).length ?? 0;
    if (omitted) pairs.set("Insertion snaps", `${omitted} nested snap${omitted === 1 ? "" : "s"} omitted at available coordinate precision. Move the instance nearer the origin.`);
  }
  const list = document.createElement("dl");
  for (const [label, value] of pairs) {
    const term = document.createElement("dt");
    const desc = document.createElement("dd");
    term.textContent = label;
    desc.textContent = value;
    if (label === "Entity ID") {
      desc.dataset.testid = "entity-id";
      desc.style.userSelect = "all";
    }
    list.append(term, desc);
  }
  properties.replaceChildren(list);
  if (item.kind === "dimension") {
    const note = document.createElement("p");
    note.className = "drafting-note";
    note.textContent = item.mode === "jogged-radius" ? "Radial-local coordinates start at the true center. +X points toward the label placement and +Y points left of that direction. Jog orientation controls the collinear return." : item.mode === "arc-length" ? "This dimension measures the saved source arc span. Placement sets the display radius." : item.mode === "ordinate" ? "This ordinate measures a feature coordinate in its own datum frame. The label displays its absolute value." : item.mode === "angular" ? "This angular dimension stores independent source geometry. Placement selects the measured sector." : "source" in item
      ? "This dimension stores an independent copy of the source curve."
      : "Dimensions use independent extension origins. Labels show up to 10 significant digits in drawing units.";
    properties.append(note);
  }
  properties.append(createGeometryEditor(item, layer.locked, read => run(() => {
    applyGeometry(item, read());
    properties.querySelector<HTMLButtonElement>("[data-testid=apply-geometry-edit]")?.focus();
  })));

}

function updateBlockControls() {
  const choice = blockDefinitions.value;
  const options = history.document.blocks.map(block => {
    const option = document.createElement("option");
    option.value = block.id;
    option.textContent = block.name;
    return option;
  });
  blockDefinitions.replaceChildren(...options);
  if (options.some(option => option.value === choice)) blockDefinitions.value = choice;
  const hasDefinitions = options.length > 0;
  blockDefinitions.disabled = !hasDefinitions;
  html<HTMLButtonElement>("block-insert").disabled = !hasDefinitions;
  html<HTMLButtonElement>("block-define").disabled = selected.size === 0;
  html<HTMLButtonElement>("block-redefine").disabled = !hasDefinitions || selected.size === 0;
}

function updateSelection() {
  const visible = new Set(visibleProjectedEntities(history.document).map(item => item.owner.id));
  selected = new Set([...selected].filter(item => visible.has(item)));
  html<HTMLButtonElement>("delete").disabled = selected.size === 0;
  html<HTMLButtonElement>("explode").disabled = selected.size === 0;
  html<HTMLButtonElement>("join-multiple").disabled = selected.size < 2;
  updateBlockControls();
  renderProperties();
  renderViewport();
}

function render() {
  if (conversionDraft && conversionDraft.serial !== history.changeSerial) {
    conversionDraft = undefined;
    updateConversionControls();
  }
  if (splineEditDraft && splineEditDraft.serial !== history.changeSerial) {
    splineEditDraft = undefined;
    updateSplineEditControls();
  }
  if (splineDraftSerial !== undefined && splineDraftSerial !== history.changeSerial) {
    points = [];
    splineDraftSerial = undefined;
    splinePreview = undefined;
    updateCoordinatePlaceholder();
  }
  authoredContinuation.current(history.document);
  const stalePolyline = polylineDraft !== undefined && polylineDraft.serial !== history.changeSerial;
  if (stalePolyline) {
    polylineDraft = undefined;
    showPolylineWidths(zeroPolylineWidth);
    coordinateInput.value = "";
    updateCoordinatePlaceholder();
  }
  const staleContinuation = continuationDraft !== undefined && continuationDraft.serial !== history.changeSerial;
  if (staleContinuation) {
    continuationDraft = undefined;
    points = [];
    coordinateInput.value = "";
    updateCoordinatePlaceholder();
    updateArcControls();
  }
  reportOpen.hidden = history.document.dwgImport === undefined;
  mirrorText.checked = history.document.mirrorText;
  const staleOffset = offsetDraft !== undefined && offsetDraft.serial !== history.changeSerial;
  if (staleOffset && tool === "offset") {
    selected.clear();
    setTool("select", false);
  }
  const staleSeries = dimensionSeries !== undefined && !dimensionSeries.active;
  if (staleSeries) {
    dimensionSeries = undefined;
    updateCoordinatePlaceholder();
  }
  const staleBreak = breakDraft !== undefined && breakDraft.serial !== history.changeSerial;
  if (staleBreak) breakDraft = undefined;
  const staleDimensionCurve = curveDimensionDraft !== undefined && curveDimensionDraft.revision !== history.revision;
  const staleArc = arcDraftRevision !== undefined && arcDraftRevision !== history.revision;
  if (staleArc) {
    points = [];
    arcDraftRevision = undefined;
    updateCoordinatePlaceholder();
  }
  const staleRectangle = rectangleDraftRevision !== undefined && rectangleDraftRevision !== history.revision;
  if (staleRectangle) {
    points = [];
    rectangleDraftRevision = undefined;
    updateCoordinatePlaceholder();
  }
  const staleCircle = circleDraftRevision !== undefined && circleDraftRevision !== history.revision;
  if (staleCircle) {
    points = [];
    tangentPicks = [];
    tangentTriplePreview = undefined;
    circleDraftRevision = undefined;
    updateCoordinatePlaceholder();
  }
  const staleDimensionPoints = dimensionPointDraftRevision !== undefined && dimensionPointDraftRevision !== history.revision;
  if (staleDimensionPoints) {
    points = [];
    dimensionPointDraftRevision = undefined;
    updateCoordinatePlaceholder();
  }
  const staleAngularPick = angularPickDraft !== undefined && angularPickDraft.revision !== history.revision;
  if (staleAngularPick) angularPickDraft = undefined;
  if (staleDimensionCurve) curveDimensionDraft = undefined;
  const current = history.document;
  nameInput.value = current.name;
  unitsInput.value = current.units;
  html("footer-unit").textContent = current.units;
  html("entity-count").textContent = `${current.entities.length} ${current.entities.length === 1 ? "entity" : "entities"}` +
    (current.solids.length ? ` · ${current.solids.length} ${current.solids.length === 1 ? "solid" : "solids"}` : "");
  html("dirty-indicator").classList.toggle("dirty", current !== savedDocument);
  html<HTMLButtonElement>("undo").disabled = !history.canUndo;
  html<HTMLButtonElement>("redo").disabled = !history.canRedo;
  renderLayers();
  renderSolids();
  modelView.sync(current);
  updateSelection();
  document.title = `${current.name} · CAD Studio`;
  if (staleOffset) message("Offset finished because the drawing changed.");
  if (stalePolyline || staleContinuation || (staleArc && tool === "arc") || (staleRectangle && tool === "rectangle") || (staleCircle && tool === "circle") || (staleBreak && isBreakTool(tool)) || ((staleDimensionCurve || staleAngularPick || staleDimensionPoints || staleSeries) && tool === "dimension")) message(instructions());
}

function fit() {
  cancelSelectionDrag();
  const view = fittedView(history.document);
  center = view.center;
  scale = view.scale;
  renderViewport();
}

function fittedView(drawing: CadDocument) {
  const box = bounds(visibleProjectedEntities(drawing).flatMap(group => group.members.map(member => member.entity)));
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
  cancelSelectionDrag();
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
    let tolerance = 9;
    for (const group of visibleProjectedEntities(history.document)) {
      for (const candidate of projectedSnapCandidates(group)) {
        if (!enabledSnapModes.has(candidate.mode)) continue;
        const gap = distance(candidate.point, raw) * scale;
        if (gap <= tolerance) {
          snapMarker = candidate;
          tolerance = gap;
        }
      }
    }
    if (snapMarker) return snapMarker.point;
  }
  if (html<HTMLInputElement>("grid-snap").checked) {
    const snapped = { x: Math.round(raw.x / gridSpacing) * gridSpacing, y: Math.round(raw.y / gridSpacing) * gridSpacing };
    if (Number.isFinite(snapped.x) && Number.isFinite(snapped.y)) return snapped;
  }
  return raw;
}

function cursorReadout(position: Point) {
  html("cursor-coordinates").textContent = `X ${position.x.toFixed(3)}   Y ${position.y.toFixed(3)}`;
  html("snap-readout").textContent = snapMarker ? ` · ${snapModeLabels[snapMarker.mode]}` : "";
}

function applySelection(ids: readonly string[], toggle: boolean) {
  if (!toggle) selected.clear();
  for (const id of ids) {
    if (toggle && selected.has(id)) selected.delete(id);
    else selected.add(id);
  }
  updateSelection();
}

function renderSelectionRegion() {
  const overlay = document.querySelector("#selection-overlay")!;
  const gesture = selectionDrag;
  if (!gesture?.moved) {
    overlay.replaceChildren();
    return;
  }
  const a = toScreen(gesture.anchor);
  const b = toScreen(gesture.position);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  if (![a.x, a.y, width, height].every(Number.isFinite)) {
    overlay.replaceChildren();
    return;
  }
  overlay.replaceChildren(svg("rect", {
    x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height,
    class: `selection-region ${gesture.mode}`, "data-testid": "selection-region", "data-selection-mode": gesture.mode,
  }));
}

function entityAt(event: PointerEvent): string | undefined {
  return (event.target as Element).closest<SVGElement>("[data-entity-id]")?.dataset.entityId;
}

function beginSelectionDrag(event: PointerEvent, position: Point) {
  selectionDrag = {
    pointer: event.pointerId, startX: event.clientX, startY: event.clientY, anchor: position, position,
    mode: "window", moved: false, toggle: event.shiftKey,
    hitId: entityAt(event),
  };
  canvas.setPointerCapture(event.pointerId);
}

function moveSelectionDrag(event: PointerEvent, position: Point) {
  if (selectionDrag?.pointer !== event.pointerId) return;
  const dx = event.clientX - selectionDrag.startX;
  const dy = event.clientY - selectionDrag.startY;
  selectionDrag.moved ||= Math.hypot(dx, dy) >= selectionThreshold;
  selectionDrag.position = position;
  selectionDrag.mode = dx < 0 ? "crossing" : "window";
  renderSelectionRegion();
}

function cancelSelectionDrag() {
  const gesture = selectionDrag;
  selectionDrag = undefined;
  if (gesture && canvas.hasPointerCapture(gesture.pointer)) canvas.releasePointerCapture(gesture.pointer);
  renderSelectionRegion();
}

function finishSelectionDrag(event: PointerEvent) {
  if (selectionDrag?.pointer !== event.pointerId || event.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  moveSelectionDrag(event, toModel(event.clientX - rect.x, event.clientY - rect.y));
  const gesture = selectionDrag;
  cancelSelectionDrag();
  if (gesture.moved) {
    const ids = selectInRegion(history.document, gesture.anchor, gesture.position, gesture.mode);
    applySelection(ids, gesture.toggle);
    message(`${gesture.mode === "window" ? "Window" : "Crossing"} · ${selected.size} selected.`);
  } else {
    applySelection(gesture.hitId ? [gesture.hitId] : [], gesture.toggle);
    message(instructions());
  }
}

function finishLine(closed: boolean) {
  if (closed) {
    if (points.length < 3) throw new Error("Close needs at least two line segments.");
    const first = points[0];
    const last = points.at(-1)!;
    if (!samePoint(first, last)) appendShape({ kind: "line", start: last, end: first });
  }
  setTool("select", false);
  message(closed ? "Line sequence closed." : "Line sequence finished.");
}

function undoLineSegment() {
  const revision = lineRevisions.at(-1);
  if (revision === undefined) throw new Error("This line sequence has no segment to undo.");
  if (history.revision !== revision) throw new Error("The current change is outside this line sequence. Finish the line before undoing other changes.");
  if (!history.undo(revision)) throw new Error("This segment is beyond the retained Undo history.");
  authoredContinuation.clear();
  lineRevisions.pop();
  points.pop();
  clearPointerPreview();
  render();
  message(`Line segment undone. ${instructions()}`);
}

function createLines(vertices: readonly Point[], closed: boolean) {
  if (vertices.length < (closed ? 3 : 2)) throw new Error(closed ? "Close needs at least two line segments." : "Line needs at least two points.");
  const shapes = vertices.slice(1).map((end, index): Shape => ({ kind: "line", start: vertices[index], end }));
  if (closed && !samePoint(vertices[0], vertices.at(-1)!)) shapes.push({ kind: "line", start: vertices.at(-1)!, end: vertices[0] });
  appendAuthoredShapes(shapes);
}

function polylineInstructions() {
  const path = polylineDraft?.path;
  if (!path) return "Polyline · Specify the first vertex or use the latest endpoint.";
  const pendingKind = polylinePendingKind();
  if (pendingKind === "center") return path.pendingPick?.kind === "center"
    ? "Polyline · Specify the end direction. The endpoint is projected onto this ray." : "Polyline · Specify the arc center.";
  if (pendingKind) return path.pendingPick?.kind === pendingKind
    ? "Polyline · Specify the arc endpoint." : `Polyline · Specify the arc ${pendingKind} point.`;
  if (polylineMode.value === "tangent") return path.hasSegment
    ? "Polyline · Specify the tangent arc endpoint." : "Polyline · Add a line or another arc to establish a direction.";
  if (polylineMode.value === "angle") return "Polyline · Enter a signed included angle and specify the arc endpoint.";
  if (polylineMode.value === "radius") return "Polyline · Enter a signed radius and specify the arc endpoint.";
  if (polylineMode.value === "center-angle") return "Polyline · Enter a signed included angle, then pick the center to add the arc.";
  if (polylineMode.value === "center-chord") return "Polyline · Enter a signed chord length, then pick the center to add the arc.";
  if (polylineMode.value === "radius-angle") return "Polyline · Enter a positive radius and signed angle, then pick the chord direction to add the arc.";
  return path.hasSegment ? "Polyline · Specify an endpoint or enter a positive tangent length."
    : "Polyline · Specify the line endpoint.";
}

function previewPolylineNumber(input: string) {
  try { return scalar(input); }
  catch { return undefined; }
}

function polylinePendingKind(): PolylinePendingPick["kind"] | undefined {
  if (polylineMode.value === "3p") return "through";
  if (polylineMode.value === "direction") return "direction";
  if (polylineMode.value === "center") return "center";
}

const polylineFields = { angle: polylineAngle, radius: polylineRadius, chord: polylineChord };
type PolylineField = keyof typeof polylineFields;
type PolylineParameters = Partial<Record<PolylineField, number>>;

function activePolylineFields(): readonly PolylineField[] {
  switch (polylineMode.value) {
    case "angle":
    case "center-angle": return ["angle"];
    case "radius": return ["radius"];
    case "center-chord": return ["chord"];
    case "radius-angle": return ["radius", "angle"];
    default: return [];
  }
}

function previewPolylineParameters(): PolylineParameters | undefined {
  const parameters: PolylineParameters = {};
  for (const field of activePolylineFields()) {
    const value = previewPolylineNumber(polylineFields[field].value.trim());
    if (value === undefined) return;
    parameters[field] = value;
  }
  return parameters;
}

function polylineSegmentAtPick(point: Point, path: PolylineDraft, parameters?: PolylineParameters): DraftSegment {
  const clockwise = polylineClockwise.checked;
  const read = (field: PolylineField) => parameters?.[field] ?? scalar(polylineFields[field].value.trim());
  switch (polylineMode.value) {
    case "tangent": return { kind: "tangent", end: point };
    case "angle": return { kind: "angle", end: point, angle: read("angle") };
    case "radius": return { kind: "radius", end: point, radius: read("radius"), clockwise };
    case "center-angle": return { kind: "center-angle", center: point, angle: read("angle") };
    case "center-chord": return { kind: "center-chord", center: point, chord: read("chord"), clockwise };
    case "radius-angle": return { kind: "radius-angle", radius: read("radius"), angle: read("angle"), directionPoint: point };
    case "center":
      if (path.pendingPick?.kind === "center") return { kind: "center", center: path.pendingPick.point, endDirection: point, clockwise };
      throw new GeometryDomainError("Specify the arc center first.");
    case "3p":
      if (path.pendingPick?.kind === "through") return { kind: "3p", through: path.pendingPick.point, end: point };
      throw new GeometryDomainError("Specify the arc through point first.");
    case "direction":
      if (path.pendingPick?.kind === "direction") return { kind: "direction", directionPoint: path.pendingPick.point, end: point };
      throw new GeometryDomainError("Specify the arc direction point first.");
    default: return { kind: "line", end: point };
  }
}

function polylineWidthInputs(): PolylineWidth {
  return { start: scalar(polylineStartWidth.value.trim()), end: scalar(polylineEndWidth.value.trim()) };
}

function previewPolylineWidths(): PolylineWidth | undefined {
  const start = previewPolylineNumber(polylineStartWidth.value.trim());
  const end = previewPolylineNumber(polylineEndWidth.value.trim());
  return start === undefined || end === undefined ? undefined : { start, end };
}

function showPolylineWidths(width: PolylineWidth) {
  polylineStartWidth.value = String(width.start);
  polylineEndWidth.value = String(width.end);
}

function appendPolylineSegment(path: PolylineDraft, segment: DraftSegment) {
  path.append(segment, polylineWidthInputs());
  showPolylineWidths(path.width);
}

function finishPolyline(closure: PolylineClosure) {
  const path = polylineDraft?.path;
  if (!path) throw new Error("Specify a polyline start and at least one segment.");
  appendShape(closure === "open" ? path.finish() : path.finish(closure, polylineWidthInputs()));
  message(closure === "open" ? "Polyline created." : "Closed polyline created.");
}

function undoPolylineSegment() {
  const path = polylineDraft?.path;
  if (path) {
    const removed = path.hasSegment;
    path.undo();
    if (removed) showPolylineWidths(path.width);
  }
  coordinateInput.value = "";
  updateCoordinatePlaceholder();
  renderPreview();
  message(polylineInstructions());
}

function mixedPolylineFromCommand(args: readonly string[], reference?: Point) {
  const usage = `Use ${mixedPolylineSyntax}.`;
  if (!args[0]) throw new Error(usage);
  const start = args[0].toLowerCase() === "continue" ? latestContinuationFrame().point : resolvePoint(args[0], reference);
  const path = new PolylineDraft(start);
  let index = 1;
  const take = () => {
    const value = args[index++];
    if (value === undefined) throw new Error(usage);
    return value;
  };
  const takeOrientation = () => {
    const orientation = take().toLowerCase();
    if (orientation !== "ccw" && orientation !== "cw") throw new Error("Choose ccw or cw for the polyline arc orientation.");
    return orientation === "cw";
  };
  while (index < args.length) {
    const anchor = path.endpoint;
    const keyword = take().toLowerCase();
    if ((keyword === "close" || keyword === "close-arc") && index === args.length) {
      return path.finish(keyword === "close" ? "straight" : "tangent");
    }
    if (keyword === "width" || keyword === "halfwidth") {
      const factor = keyword === "halfwidth" ? 2 : 1;
      path.setWidth(scalar(take()) * factor, scalar(take()) * factor);
    } else if (keyword === "line") path.append({ kind: "line", end: resolvePoint(take(), anchor) });
    else if (keyword === "length") path.append({ kind: "length", length: scalar(take()) });
    else if (keyword === "arc") {
      const mode = take().toLowerCase();
      if (mode === "tangent") path.append({ kind: "tangent", end: resolvePoint(take(), anchor) });
      else if (mode === "3p") {
        const through = resolvePoint(take(), anchor);
        path.append({ kind: "3p", through, end: resolvePoint(take(), through) });
      } else if (mode === "angle") {
        const angle = scalar(take());
        path.append({ kind: "angle", angle, end: resolvePoint(take(), anchor) });
      } else if (mode === "direction") {
        const directionPoint = resolvePoint(take(), anchor);
        path.append({ kind: "direction", directionPoint, end: resolvePoint(take(), directionPoint) });
      } else if (mode === "radius") {
        const radius = scalar(take());
        const clockwise = takeOrientation();
        path.append({ kind: "radius", radius, clockwise, end: resolvePoint(take(), anchor) });
      } else if (mode === "radius-angle") {
        const radius = scalar(take());
        const angle = scalar(take());
        path.append({ kind: "radius-angle", radius, angle, directionPoint: resolvePoint(take(), anchor) });
      } else if (mode === "center" || mode === "center-angle" || mode === "center-chord") {
        const center = resolvePoint(take(), anchor);
        if (mode === "center") {
          const clockwise = takeOrientation();
          path.append({ kind: "center", center, endDirection: resolvePoint(take(), center), clockwise });
        } else if (mode === "center-angle") {
          path.append({ kind: "center-angle", center, angle: scalar(take()) });
        } else {
          const chord = scalar(take());
          path.append({ kind: "center-chord", center, chord, clockwise: takeOrientation() });
        }
      } else throw new Error(usage);
    } else throw new Error(usage);
  }
  return path.finish();
}

function defaultCapHeight() {
  return String(Number((2.5 / unitMillimetres[history.document.units]).toPrecision(8)));
}

function visibleModelEntity(id: string | undefined) {
  const drawing = history.document;
  const item = drawing.entities.find(candidate => candidate.id === id);
  return item && drawing.layers.find(layer => layer.id === item.layerId)?.visible ? item : undefined;
}

function activeAngularCircle(id: string | undefined) {
  const item = visibleModelEntity(id);
  if (item?.kind !== "circle") throw new Error("Pick a visible circle for the angular dimension.");
  return item;
}

function dimensionSegment(item: Extract<Entity,{kind:"polyline"}>, pick: number | Point) {
  const segments = polylineSegments(item);
  const index = typeof pick === "number" ? pick-1 : pickProjectedSegment(segments,pick);
  const edge = Number.isSafeInteger(index) && index >= 0 ? segments[index] : undefined;
  if (!edge) throw new Error("The polyline segment index is out of range.");
  return {index,edge};
}

function pickedAngularLine(item: Entity | undefined,pick: number | Point | undefined): PickedLine {
  if (item?.kind === "line") return {id:item.id,segment:{start:item.start,end:item.end}};
  if (item?.kind !== "polyline") throw new Error("Pick a visible line or straight polyline segment.");
  if (pick === undefined) throw new Error("Specify a 1-based segment index for each polyline operand.");
  const {index,edge} = dimensionSegment(item,pick);
  if (edge.kind !== "line") throw new Error("Pick a straight polyline segment.");
  return {id:item.id,index,segment:{start:edge.start,end:edge.end}};
}

function angularLinePair(first: PickedLine, second: PickedLine) {
  if (first.id === second.id && first.index === second.index) throw new Error("Pick a different straight edge.");
  const source: AngularLinePair = {kind:"line-pair",first:first.segment,second:second.segment};
  return {source,second,vertex:angularLineVertex(source)};
}

function angularCirclePick({center,radius}: Readonly<{center:Point;radius:number}>, pick: Point): Omit<AngularCircleSource,"second"> {
  return {kind:"circle-angle",center,radius,firstAngle:angularCircleFirstAngle({center,radius},pick)};
}

function curvedDimensionPick(id: string | undefined, segment?: number | Point, allowCircle = true): CurvedDimensionPick {
  const sourceError = allowCircle ? "Pick a visible circle, arc or curved polyline segment for the radial dimension."
    : "Pick a visible arc or curved polyline segment.";
  const item = visibleModelEntity(id);
  if (!item) throw new Error(sourceError);
  let source: RadialSource;
  let index: number | undefined;
  if ((allowCircle && item.kind === "circle") || item.kind === "arc") {
    if (typeof segment === "number") throw new Error("A segment index is only used with a polyline.");
    const {center,radius} = item;
    source = item.kind === "circle" ? {kind:"circle",center,radius} :
      {kind:"arc",center,radius,startAngle:item.startAngle,signedSweepAngle:item.sweepAngle};
  } else if (item.kind === "polyline") {
    if (segment === undefined) throw new Error("Specify a 1-based segment index for a polyline source.");
    const resolved = dimensionSegment(item,segment);
    const {edge} = resolved;
    index = resolved.index;
    if (edge.kind !== "arc") throw new Error("The dimension source must be a curved polyline segment.");
    source = {kind:"polyline-arc",start:edge.start,end:edge.end,bulge:edge.bulge};
  } else {
    throw new Error(sourceError);
  }
  return {id:item.id,index,source,center:radialSourceFrame(source).center};
}

function arcExtensionSettings(source: RadialSource): RadialExtensionStyle | undefined {
  return source.kind === "circle" ? undefined : {enabled:dimensionArcExtension.checked,gap:scalar(dimensionArcGap.value)};
}

function addJoggedRadiusDimension(
  source: RadialSource, origin: Point, placement: Point, jog: Point, height: number, angle?: number, extension?: RadialExtensionStyle,
) {
  appendShape(joggedRadiusDimensionFromSource(source,origin,placement,jog,height,angle,extension));
  curveDimensionDraft = undefined;
  points = [];
  updateCoordinatePlaceholder();
  renderViewport();
  message("Jogged radius dimension created.");
}

function addRadialDimension(mode: RadialMode, source: RadialSource, placement: Point, height: number, extension?: RadialExtensionStyle) {
  appendShape(radialDimensionFromSource(mode,source,placement,height,extension));
  curveDimensionDraft = undefined;
  renderViewport();
  message(mode === "radius" ? "Radius dimension created." : "Diameter dimension created.");
}

function addAngularDimension(source: AngularSource, placement: Point, height: number) {
  appendShape(angularDimensionFromSource(source,placement,height));
  curveDimensionDraft = undefined;
  angularPickDraft = undefined;
  points = [];
  renderViewport();
  message("Angular dimension created.");
}

function addArcLengthDimension(
  source: CurvedDimensionSource, placement: Point, textHeight: number, span?: ArcLengthSpan, symbol?: ArcLengthSymbol,
) {
  appendShape(arcLengthDimensionFromSource(source,placement,textHeight,span,symbol));
  curveDimensionDraft = undefined;
  renderViewport();
  message("Arc length dimension created.");
}

function stageArcLengthPick(position: Point, requireOnSource: boolean) {
  const draft = curveDimensionDraft;
  if (!draft || draft.revision !== history.revision || draft.source.kind === "circle") {
    throw new Error("Pick a source arc or curved polyline segment first.");
  }
  const pick = arcLengthParameterAtPick(draft.source,position,requireOnSource);
  const previous = draft.arcPicks?.[0];
  if (previous && (previous.parameter === pick.parameter || samePoint(previous.point,pick.point))) {
    throw new Error("Pick distinct endpoints for the measured arc span.");
  }
  curveDimensionDraft = {...draft,arcPicks:[...(draft.arcPicks ?? []),pick]};
  renderViewport();
  message(instructions());
}

function editDimensionSeries(target: Point) {
  const draft = dimensionSeries;
  if (!draft?.active) throw new Error("Pick the source dimension first.");
  const properties = chooseSeriesProperties(seriesProperties.value);
  const baseline = draft.mode === "baseline";
  const originalSerial = history.changeSerial;
  draft.add(target,id("entity"),{
    properties,textHeight:properties === "current" ? scalar(dimensionHeight.value) : undefined,
    spacing:baseline ? scalar(seriesSpacing.value) : undefined,side:baseline ? chooseSeriesSide(seriesSide.value) : undefined,
  });
  if (history.changeSerial !== originalSerial) authoredContinuation.clear();
  render();
  message(instructions());
}

function undoDimensionSeriesRow() {
  if (!dimensionSeries?.undo()) throw new Error("There is no retained row to undo in this dimension series.");
  authoredContinuation.clear();
  render();
  message(`Dimension row undone. ${instructions()}`);
}

function finishDimensionSeries() {
  setTool("select",false);
  message("Dimension series finished.");
}

function stageDimensionPoint(position: Point) {
  dimensionPointDraftRevision = history.revision;
  points.push(position);
}

function updateConversionControls() {
  html("convert-polyline-settings").hidden = tool !== "convertpolyline";
  const ready = Boolean(conversionDraft);
  html<HTMLButtonElement>("convert-polyline-preview").disabled = !ready;
  html<HTMLButtonElement>("convert-polyline-apply").disabled = !ready;
}

function stagePolylineConversion(id: string | undefined) {
  const target = history.document.entities.find(entity => entity.id === id);
  if (target?.kind !== "line" && target?.kind !== "arc" && target?.kind !== "spline") {
    throw new Error("Pick a standalone line, arc or spline.");
  }
  conversionDraft = { sourceId: target.id, serial: history.changeSerial };
  selected = new Set([target.id]);
  updateConversionControls();
}

function conversionRequest(): PolylineConversionRequest {
  const mode = html<HTMLSelectElement>("convert-polyline-mode").value as "line" | "arc";
  const source = html<HTMLSelectElement>("convert-polyline-source").value as "keep" | "replace";
  const precision = scalar(html<HTMLInputElement>("convert-polyline-precision").value);
  const tolerance = html<HTMLInputElement>("convert-polyline-tolerance").value.trim();
  return { mode, source, precision, ...(tolerance ? { tolerance: scalar(tolerance) } : {}) };
}

function previewPolylineConversion() {
  const draft = conversionDraft;
  const target = history.document.entities.find(entity => entity.id === draft?.sourceId);
  if (!draft || draft.serial !== history.changeSerial || (target?.kind !== "line" && target?.kind !== "arc" && target?.kind !== "spline")) {
    throw new Error("Pick a standalone line, arc or spline.");
  }
  draft.prepared = undefined;
  try {
    draft.prepared = history.preparePolylineConversion(target.id, conversionRequest());
  } finally {
    renderPreview();
  }
  const { polylines, toleranceUnits } = draft.prepared.plan;
  const count = polylines.length;
  const segments = polylines.reduce((total, shape) => total + shape.vertices.length - (shape.closed ? 0 : 1), 0);
  const allowance = toleranceUnits === undefined ? ""
    : ` Certified error allowance is approximately ${roundLatticeRatio(toleranceUnits, 1n).toPrecision(4)} ${history.document.units}.`;
  message(`Previewing ${count} ${count === 1 ? "polyline" : "polylines"} with ${segments} ${segments === 1 ? "segment" : "segments"}.${allowance}`);
}

function applyPolylineConversion(targetId: string, request: PolylineConversionRequest, prepared?: PreparedPolylineConversion) {
  const sourceKind = history.document.entities.find(item => item.id === targetId)?.kind;
  const result = reserveDocumentIds(() => {
    const createId = () => id("entity");
    return prepared ? prepared.commit(createId) : history.convertToPolyline(targetId, request, createId);
  });
  if (!result.changed) return;
  selected = new Set(result.ids);
  authoredContinuation.clear();
  setTool("select", false);
  publishDocumentChange();
  const loss = request.source === "replace" && sourceKind === "spline" ? " Undo restores the original spline and fit data." : "";
  message(`Created ${result.ids.length} ${result.ids.length === 1 ? "polyline" : "polylines"}.${loss}`);
}

function conversionFromCommand(tokens: ReturnType<typeof tokenizeCommand>): PolylineConversionRequest {
  const syntax = "Use convertpolyline ID [line|arc] [PRECISION] [keep|replace] [tolerance VALUE].";
  const request: { mode?: "line" | "arc"; precision?: number; tolerance?: number; source?: "keep" | "replace" } = {};
  if (tokens.some(token => token.quoted)) throw new Error(syntax);
  for (let i = 0; i < tokens.length; i++) {
    const option = tokens[i].value.toLowerCase();
    if ((option === "line" || option === "arc") && request.mode === undefined) request.mode = option;
    else if ((option === "keep" || option === "replace") && request.source === undefined) request.source = option;
    else if (option === "tolerance" && request.tolerance === undefined && i + 1 < tokens.length) request.tolerance = scalar(tokens[++i].value);
    else if (/^\d+$/.test(option) && request.precision === undefined) request.precision = scalar(option);
    else throw new Error(syntax);
  }
  return request;
}

function activeSplineEditSource(): Extract<Entity, { kind: "spline" }> | undefined {
  const source = history.document.entities.find(entity => entity.id === splineEditDraft?.sourceId);
  return source?.kind === "spline" ? source : undefined;
}

function splineEditPoints(source: Spline): readonly Point[] {
  return ["move-fit", "add-fit", "delete-fit", "kink-fit"].includes(splineEditMode.value)
    ? source.fit?.points ?? [] : source.controlPoints;
}

function splineEditLimit(source: Spline): number {
  const count = splineEditPoints(source).length;
  return count + (count && splineEditMode.value === "add-fit" ? 1 : 0);
}

function splinePointEdit(): boolean {
  return ["move-control", "add-control", "move-fit", "add-fit"].includes(splineEditMode.value);
}

function splineEditInstructions(): string {
  if (!splineEditDraft) return "Edit Spline · Pick a visible spline.";
  if (splinePointEdit()) {
    return splineEditDraft.position
      ? "Edit Spline · Preview ready. Apply or pick another position."
      : `Edit Spline · Point ${splineEditDraft.index}. Choose an index or set the new position.`;
  }
  return "Edit Spline · Choose the edit parameters, then Preview or Apply.";
}

function updateSplineEditControls() {
  html("spline-edit-settings").hidden = tool !== "splinedit";
  const mode = splineEditMode.value;
  const fitPoints = ["move-fit", "add-fit", "delete-fit", "kink-fit"].includes(mode);
  const indexed = fitPoints || ["move-control", "add-control", "delete-control", "weight"].includes(mode);
  const source = activeSplineEditSource();
  const pointEdit = splinePointEdit();
  html("spline-edit-index-settings").hidden = !indexed;
  html("spline-edit-index-label").textContent = mode === "add-fit" ? "Insertion slot (last + 1 appends)" : fitPoints ? "Fit point" : "Control vertex";
  splineEditKnot.parentElement!.hidden = mode !== "add-control" && mode !== "delete-control";
  html("spline-edit-knot-label").textContent = mode === "delete-control" ? "Knot number override" : "Knot override";
  splineEditValue.parentElement!.hidden = !["add-control", "weight", "insert-knot", "elevate", "kink-at", "fit-parameterization", "fit-tolerance", "fit-start", "fit-end", "fit-seam", "open-control"].includes(mode);
  html("spline-edit-value-label").textContent = mode === "elevate" ? "New degree" : mode === "insert-knot" || mode === "kink-at" ? "Original-domain parameter"
    : mode === "fit-parameterization" ? "Chord, centripetal or uniform"
    : mode === "fit-tolerance" ? "Fit tolerance"
    : mode === "open-control" ? "Retained end parameter (optional)"
    : mode.startsWith("fit-") ? "Direction X,Y or default" : "Weight";
  html<HTMLButtonElement>("spline-edit-preview").disabled = !source || (pointEdit && !splineEditDraft?.position);
  html<HTMLButtonElement>("spline-edit-apply").disabled = !source || (pointEdit && !splineEditDraft?.position);
  html<HTMLButtonElement>("spline-edit-previous").disabled = !source || splineEditDraft?.index === 1;
  html<HTMLButtonElement>("spline-edit-next").disabled = !source || (splineEditDraft?.index ?? 1) >= splineEditLimit(source);
}

function selectSplineEditSource(source: Extract<Entity, { kind: "spline" }>) {
  splineEditDraft = { sourceId: source.id, serial: history.changeSerial, index: 1 };
  selected = new Set([source.id]);
  splineEditIndex.value = "1";
  splineEditValue.value = "";
  splineEditKnot.value = "";
  updateSplineEditControls();
}

function changeSplineEditIndex(index: number) {
  const draft = splineEditDraft;
  const source = activeSplineEditSource();
  if (!draft || !source || !Number.isInteger(index) || index < 1 || index > splineEditLimit(source)) {
    throw new Error("Choose a valid spline edit point number.");
  }
  draft.index = index;
  draft.position = undefined;
  draft.preview = undefined;
  splineEditIndex.value = String(index);
  if (splineEditMode.value === "weight") splineEditValue.value = String(source.weights[index - 1]);
  updateSplineEditControls();
  renderPreview();
  message(splineEditInstructions());
}

function splineEditOperation(): SplineEdit {
  if (!splineEditDraft) throw new Error("Pick a spline to edit.");
  const { index, position } = splineEditDraft;
  const mode = splineEditMode.value;
  const value = splineEditValue.value.trim();
  const override = splineEditKnot.value.trim();
  if (mode === "move-fit" || mode === "add-fit") {
    if (!position) throw new Error("Pick the new fit point position.");
    return { kind: mode, index, point: position };
  }
  if (mode === "delete-fit") return { kind: mode, index };
  if (mode === "kink-fit") return { kind: mode, index };
  if (mode === "kink-at") return { kind: "kink-fit", parameter: scalar(value) };
  if (mode === "fit-parameterization") return { kind: "fit-options", parameterization: splineParameterization(value) };
  if (mode === "fit-tolerance") return { kind: "fit-options", tolerance: scalar(value) };
  if (mode === "fit-start" || mode === "fit-end" || mode === "fit-seam") {
    if (!value) throw new Error("Enter a tangent vector or default.");
    return { kind: "fit-options", [`${mode.slice(4)}Tangent`]: value.toLowerCase() === "default" ? null : resolvePoint(value) };
  }
  if (mode === "open-control") return { kind: "open-control", ...(value ? { end: scalar(value) } : {}) };
  if (mode === "periodic-control" || mode === "nonperiodic-control") return { kind: mode };
  if (mode === "close-control" || mode === "close-control-nonperiodic") {
    return { kind: "close-control", form: mode === "close-control" ? "periodic" : "closed" };
  }
  if (mode === "open-fit" || mode === "convert-fit") return { kind: mode };
  if (mode === "close-fit" || mode === "close-fit-nonperiodic") return { kind: "close-fit", form: mode === "close-fit" ? "periodic" : "closed" };
  if (mode === "move-control" || mode === "add-control") {
    if (!position) throw new Error("Pick the new control vertex position.");
    return mode === "move-control" ? { kind: mode, index, point: position } : {
      kind: mode, after: index, point: position, ...(value ? { weight: scalar(value) } : {}),
      ...(override ? { knot: scalar(override) } : {}),
    };
  }
  if (mode === "delete-control") return { kind: mode, index, ...(override ? { knotIndex: scalar(override) } : {}) };
  if (mode === "weight") return { kind: mode, index, weight: scalar(value) };
  if (mode === "insert-knot") return { kind: mode, parameter: scalar(value) };
  if (mode === "elevate") return { kind: mode, degree: scalar(value) };
  return { kind: mode === "reverse" ? "reverse" : "purge-fit" };
}

function previewSplineEdit(position?: Point) {
  const draft = splineEditDraft;
  const source = activeSplineEditSource();
  if (!draft || !source || draft.serial !== history.changeSerial) throw new Error("Pick a spline to edit.");
  if (position) draft.position = position;
  draft.preview = undefined;
  let notice: string | undefined;
  try {
    const result = planSplineEdit(source, splineEditOperation());
    draft.preview = result.spline;
    notice = splineEditNotice(source, result.spline);
  } finally {
    updateSplineEditControls();
    renderPreview();
  }
  message(notice ? `${splineEditInstructions()} Preview: ${notice}` : splineEditInstructions());
}

function renderSplineEditPreview(preview: Element) {
  const draft = splineEditDraft;
  const source = activeSplineEditSource();
  if (!source || !draft) return;
  const activePoints = splineEditPoints(source);
  const isFit = activePoints !== source.controlPoints;
  const frame = activePoints.map(toScreen);
  const closeGuide = source.form === "periodic" || (isFit && source.form === "closed");
  const polyline = closeGuide && frame.length ? [...frame, frame[0]] : frame;
  if (polyline.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    preview.append(svg("polyline", { class: "preview-geometry", "data-testid": isFit ? "spline-fit-frame" : "spline-control-frame",
      points: polyline.map(({ x, y }) => `${x},${y}`).join(" ") }));
  }
  const candidate = draft.preview && geometry(draft.preview);
  if (candidate) {
    candidate.setAttribute("class", "preview-geometry");
    candidate.setAttribute("data-testid", "spline-edit-candidate");
    preview.append(candidate);
  }
  for (const [i, { x, y }] of frame.entries()) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    preview.append(svg("circle", { cx: x, cy: y, r: i + 1 === draft.index ? 6 : 4, class: "break-indicator",
      "data-testid": isFit ? "spline-fit-point" : "spline-control-point", [isFit ? "data-fit-index" : "data-control-index"]: i + 1, "data-active": String(i + 1 === draft.index) }));
  }
}

function pickSplineEdit(event: PointerEvent, point: Point) {
  const source = activeSplineEditSource();
  if (!source) {
    const id = entityAt(event);
    const picked = history.document.entities.find(entity => entity.id === id);
    if (picked?.kind !== "spline") throw new Error("Pick a visible spline, or explode its block instance first.");
    selectSplineEditSource(picked);
    updateSelection();
    message(splineEditInstructions());
    return;
  }
  const screen = toScreen(point);
  let found: { index: number; distance: number } | undefined;
  for (const [i, vertex] of splineEditPoints(source).entries()) {
    const candidate = distance(screen, toScreen(vertex));
    if (candidate <= 8 && (!found || candidate < found.distance || (candidate === found.distance && i + 1 === splineEditDraft!.index))) {
      found = { index: i + 1, distance: candidate };
    }
  }
  if (found) changeSplineEditIndex(found.index);
  else if (splinePointEdit()) {
    previewSplineEdit(snapped(point));
  } else message(splineEditInstructions());
}

function commitSplineEdit(targetId: string, operation: SplineEdit) {
  const target = history.document.entities.find(item => item.id === targetId);
  const priorFit = target?.kind === "spline" ? target.fit : undefined;
  const result = history.editSpline(targetId, operation);
  if (result.changed) {
    const draft = splineEditDraft;
    if (draft?.sourceId === targetId) {
      draft.serial = history.changeSerial;
      draft.position = undefined;
      draft.preview = undefined;
      draft.index = operation.kind === "add-fit" && priorFit && target?.kind === "spline" && target.form !== "open" && operation.index === 1
        ? priorFit.points.length + 1 : Math.max(1, Math.min(draft.index, splineEditLimit(activeSplineEditSource()!)));
      splineEditIndex.value = String(draft.index);
    }
    render();
  }
  updateSplineEditControls();
  const updated = history.document.entities.find(item => item.id === targetId);
  const notice = result.changed && target?.kind === "spline" && updated?.kind === "spline"
    ? splineEditNotice(target, updated) : undefined;
  message(notice ? `Spline updated. ${notice} Undo restores the original.`
    : result.changed ? "Spline updated." : "The spline is unchanged.");
}

function splineInstructions(): string {
  const pointKind = splineMethod.value === "cv" ? "control vertices" : "fit points";
  const count = points.length ? ` ${points.length} added.` : "";
  return `Spline · Pick ${pointKind}.${count} Choose Finish spline when ready.`;
}

function updateSplineControls() {
  html("spline-settings").hidden = tool !== "spline";
  html("spline-cv-settings").hidden = splineMethod.value !== "cv";
  html("spline-fit-settings").hidden = splineMethod.value !== "fit";
  for (const name of ["start", "end"]) {
    html(`spline-${name}-tangent`).parentElement!.hidden = splineFormInput.value === "periodic";
  }
  html("spline-seam-tangent").parentElement!.hidden = splineFormInput.value === "open";
  html<HTMLButtonElement>("spline-undo-point").disabled = !points.length;
}

function splineFromDraft(): Spline {
  const form = splineForm(splineFormInput.value);
  const value = (key: string) => html<HTMLInputElement>(`spline-${key}`).value;
  if (splineMethod.value === "cv") {
    const degree = scalar(value("degree"));
    if (degree > 10) throw new Error("Control-vertex spline creation supports degree 1 through 10.");
    return createControlSpline(points, degree, { form, knots: splineNumbers(value("knots")), weights: splineNumbers(value("weights")) });
  }
  return createFitSpline({
    points, parameterization: splineParameterization(value("parameterization")), tolerance: scalar(value("tolerance")),
    ...(form === "open" ? {} : { seamTangent: splineTangent(value("seam-tangent")) }),
    ...(form === "periodic" ? {} : {
      startTangent: splineTangent(value("start-tangent")), endTangent: splineTangent(value("end-tangent")),
    }),
  }, form);
}

function showSplineDraft() {
  updateSplineControls();
  try { splinePreview = splineFromDraft(); }
  catch { splinePreview = undefined; } // An incomplete draft still keeps its points and control guide.
  updateCoordinatePlaceholder();
  renderPreview();
  message(splineInstructions());
}

function finishSplineDraft() {
  const spline = splineFromDraft();
  appendShape(spline);
  setTool("select", false);
  message("Spline created.");
}

function undoSplinePoint() {
  if (!points.length) throw new Error("There is no spline point to undo.");
  points = points.slice(0, -1);
  if (!points.length) splineDraftSerial = undefined;
  showSplineDraft();
}

function pointInput(position: Point) {
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error("Coordinates exceed the numeric range.");
  const first = points[0];
  if (tool === "spline") {
    splineDraftSerial ??= history.changeSerial;
    points = [...points, position];
    showSplineDraft();
    return;
  }
  if (tool === "text") {
    textAnchor = position;
    textPosition.value = formatPoint(position);
    textHeight.value = defaultCapHeight();
    textRotation.value = "0";
    textContent.value = "";
    html("text-error").textContent = "";
    textDialog.showModal();
    textContent.focus();
    return;
  }
  if (continuationDraft?.tool === "arc") {
    const { point, tangent } = continuationDraft.frame;
    finishArc(tangentArcFromVector(point, position, tangent));
    return;
  }
  if (tool === "line") {
    if (continuationDraft?.frame.kind === "arc") throw new Error(continuationInstructions(continuationDraft));
    const last = points.at(-1);
    if (last) {
      appendAuthoredShapes([{ kind: "line", start: last, end: position }], false, false);
      continuationDraft = undefined;
      lineRevisions.push(history.revision);
    }
    points.push(position);
    if (last) render();
  } else if (tool === "dimension") {
    if (seriesMode()) {
      editDimensionSeries(position);
      return;
    }
    if (dimensionMode.value === "jogged-radius") {
      const draft = curveDimensionDraft;
      if (!draft || draft.revision !== history.revision) throw new Error("Pick a circle, arc or curved polyline segment first.");
      const [origin,placement] = points;
      if (origin && placement) {
        addJoggedRadiusDimension(draft.source,origin,placement,position,scalar(dimensionHeight.value),
          scalar(joggedAngle.value),arcExtensionSettings(draft.source));
        return;
      }
      if (origin && samePoint(draft.center,position)) throw new Error("Radial dimension placement must differ from the center.");
      stageDimensionPoint(position);
      updateCoordinatePlaceholder();
      renderViewport();
      message(instructions());
      return;
    }
    if (dimensionMode.value === "arc-length") {
      const draft = curveDimensionDraft;
      if (!draft || draft.revision !== history.revision || draft.source.kind === "circle") {
        throw new Error("Pick a source arc or curved polyline segment first.");
      }
      if (needsArcLengthPoint()) {
        stageArcLengthPick(position,true);
        return;
      }
      const [first,second] = draft.arcPicks ?? [];
      const span = arcLengthPartial.checked && first && second
        ? {start:Math.min(first.parameter,second.parameter),end:Math.max(first.parameter,second.parameter)} : undefined;
      addArcLengthDimension(draft.source,position,scalar(dimensionHeight.value),span,parseArcLengthSymbol(arcLengthSymbol.value));
      return;
    }
    if (dimensionMode.value === "ordinate") {
      const [origin,xAxis,feature] = points;
      if (feature) {
        const axis = ordinateAxis.value;
        const shape = ordinateDimensionFromPoints(
          axis === "x" || axis === "y" ? axis : "auto",
          {origin,rotation:direction(origin,xAxis),handedness:1},feature,position,scalar(dimensionHeight.value),
        );
        appendShape(shape);
        points = [];
        updateCoordinatePlaceholder();
        renderViewport();
        message("Ordinate dimension created.");
        return;
      }
      if (origin && !xAxis && samePoint(origin,position)) throw new Error("Pick a point different from the datum origin to set +X.");
      stageDimensionPoint(position);
      updateCoordinatePlaceholder();
      renderViewport();
      message(instructions());
      return;
    }
    if (dimensionMode.value === "angular-circle") {
      const draft = angularPickDraft;
      if (draft?.kind !== "circle" || draft.revision !== history.revision) throw new Error("Pick the first ray on a visible circle.");
      if (draft.second) addAngularDimension({...draft.source,second:draft.second},position,scalar(dimensionHeight.value));
      else {
        const source = angularCircleWithSecond(draft.source,position);
        angularPickDraft = {...draft,second:source.second};
        renderViewport();
        message(instructions());
      }
      return;
    }
    if (dimensionMode.value === "angular-lines") {
      const draft = angularPickDraft;
      if (draft?.kind !== "lines" || !draft.pair || draft.revision !== history.revision) throw new Error("Pick two straight edges first.");
      addAngularDimension(draft.pair.source,position,scalar(dimensionHeight.value));
      return;
    }
    if (dimensionMode.value === "angular-arc") {
      const source = curveDimensionDraft?.source;
      if (!source || source.kind === "circle" || curveDimensionDraft?.revision !== history.revision) {
        throw new Error("Pick an arc or curved polyline segment before specifying placement.");
      }
      addAngularDimension(source,position,scalar(dimensionHeight.value));
      return;
    }
    if (dimensionMode.value === "angular-points") {
      const [vertex,first,second] = points;
      if (second) {
        addAngularDimension({kind:"points",vertex,first,second},position,scalar(dimensionHeight.value));
        return;
      }
      if (vertex && samePoint(vertex,position)) throw new Error("Angular dimension rays must differ from the vertex.");
      stageDimensionPoint(position);
    } else {
      const mode = radialMode();
      if (mode) {
        if (!curveDimensionDraft || curveDimensionDraft.revision !== history.revision) throw new Error("Pick the source curve before specifying placement.");
        const extension = arcExtensionSettings(curveDimensionDraft.source);
        addRadialDimension(mode,curveDimensionDraft.source,position,scalar(dimensionHeight.value),extension);
        return;
      }
      const second = points[1];
      if (first && second) {
        appendShape(dimensionFromPoints(dimensionMode.value as DimensionOrientation, first, second, position, scalar(dimensionHeight.value)));
        points = [];
        renderViewport();
        message("Dimension created.");
        return;
      }
      if (first && samePoint(first, position)) throw new Error("Dimension extension origins must differ.");
      stageDimensionPoint(position);
    }
  } else if (tool === "polyline") {
    if (!polylineDraft) polylineDraft = { path: new PolylineDraft(position), serial: history.changeSerial };
    else {
      const { path } = polylineDraft;
      const pendingKind = polylinePendingKind();
      if (pendingKind && path.pendingPick?.kind !== pendingKind) path.pickPending(pendingKind, position);
      else appendPolylineSegment(path, polylineSegmentAtPick(position, path));
    }
  } else if (tool === "mirror") {
    if (!selected.size) throw new Error("Select geometry to mirror.");
    if (first) {
      mirrorSelection(first, position, mirrorErase.checked);
      return;
    }
    points = [position];
  } else if (tool === "revolve") {
    if (selected.size !== 1) throw new Error("Select one circle or closed polyline to revolve.");
    if (first) {
      revolveProfile(undefined, first, position, scalar(revolveAngle.value.trim()));
      return;
    }
    points = [position];
  } else if (tool === "move" || tool === "copy" || tool === "rotate" || tool === "scale") {
    if (!selected.size) throw new Error(`Select geometry to ${tool}.`);
    if (first) {
      if (tool === "scale") throw new Error("Enter a positive scale factor in Coordinates.");
      if (tool === "rotate") editSelection({ type: tool, base: first, angle: direction(first, position) });
      else editSelection({ type: tool, delta: { x: position.x - first.x, y: position.y - first.y } });
      return;
    }
    points = [position];
  } else if (isEllipseTool(tool)) {
    if (first && points[1]) {
      finishEllipse(distance(first, position));
      return;
    }
    if (first && samePoint(first, position)) throw new Error("Ellipse major axis endpoint must differ from the center.");
    points.push(position);
  } else if (tool === "arc") {
    if (first && points[1]) {
      if (numericArcMode()) throw new Error(arcInstructions(points.length));
      finishArc(arcAtPoint(position));
      return;
    }
    if (first && samePoint(first, position)) {
      throw new Error(arcMode() === "3p" || endpointArcMode() ? "Choose distinct points on the arc." : "Arc start must differ from its center.");
    }
    arcDraftRevision = history.revision;
    points.push(position);
  } else if (tool === "circle") {
    if (!first || (circleMode() === "3p" && !points[1])) {
      if (first && samePoint(first, position)) throw new Error("Choose distinct circumference points.");
      circleDraftRevision = history.revision;
      points.push(position);
    } else {
      finishCircle(circleAtPoint(position));
      return;
    }
  } else if (tool === "rectangle") {
    if (!first) {
      points = [position];
      rectangleDraftRevision = history.revision;
    } else {
      appendShape(rectangleAtPoint(first, position).polyline);
      message("Rectangle created.");
      return;
    }
  }
  updateCoordinatePlaceholder();
  renderPreview();
  message(instructions());
}

type SelectionEdit =
  | { type: "copy"; delta: Point }
  | { type: "move"; delta: Point }
  | { type: "rotate"; base: Point; angle: number }
  | { type: "scale"; base: Point; factor: number };

function editSelection(edit: SelectionEdit) {
  if (!selected.size) throw new Error(`Select geometry to ${edit.type}.`);
  const ids = [...selected];
  if (edit.type === "copy") {
    let copies: { id: string; newId: string }[] = [];
    execute(() => {
      copies = ids.map(source => ({ id: source, newId: id("entity") }));
      return { ...edit, copies };
    });
    selected = new Set(copies.map(copy => copy.newId));
    updateSelection();
  } else if (!execute({ ...edit, ids })) {
    message("Selection already at the requested transform.");
    return;
  }
  setTool("select", false);
  const status = { copy: "copied", move: "moved", rotate: "rotated", scale: "scaled" };
  message(`Selection ${status[edit.type]}.`);
}

function defineBlock(name: string, basePoint: Point, keep: boolean) {
  let blockId: string | undefined;
  let instanceId: string | undefined;
  execute(() => {
    blockId = id("block");
    instanceId = keep ? undefined : id("entity");
    return { type: "define-block", blockId, name, basePoint, sourceIds: [...selected], instanceId };
  }, () => { if (instanceId) authoredContinuation.clear(); });
  if (instanceId) {
    selected = new Set([instanceId]);
    updateSelection();
  }
  if (blockId) blockDefinitions.value = blockId;
  message(keep ? `Defined block ${name}.` : `Defined block ${name} and inserted its first instance.`);
}

function namedBlock(name: string) {
  const block = history.document.blocks.find(item => blockNameKey(item.name) === blockNameKey(name));
  if (!block) throw new Error(`Block "${name}" does not exist. Define it first.`);
  return block;
}

function chosenBlock() {
  const block = history.document.blocks.find(item => item.id === blockDefinitions.value);
  if (!block) throw new Error("Choose a block definition.");
  return block;
}

function redefineBlock(block: ReturnType<typeof chosenBlock>, basePoint: Point) {
  const changed = execute({ type: "redefine-block", blockId: block.id, basePoint, sourceIds: [...selected] });
  message(changed ? `Redefined block ${block.name}. All its instances were updated.` : `Block ${block.name} is unchanged.`);
}

function insertBlock(block: ReturnType<typeof chosenBlock>, position: Point, rotation: number, scale: number) {
  let instanceId = "";
  execute(() => {
    instanceId = id("entity");
    const entity: Entity = { kind: "insert", id: instanceId, layerId: history.document.activeLayerId,
      blockId: block.id, position, rotation: normalizeAngle(rotation), scale, handedness: 1 };
    return { type: "add", entity };
  }, () => authoredContinuation.clear());
  selected = new Set([instanceId]);
  updateSelection();
  message(`Inserted block ${block.name}.`);
}

function setMirrorText(enabled: boolean) {
  execute({ type: "set-mirrtext", enabled });
  message(enabled ? "Mirror reflects standalone text outlines." : "Mirror retains standalone text direction.");
}

mirrorText.addEventListener("change", () => run(() => setMirrorText(mirrorText.checked)));

function mirrorSelection(axisStart: Point, axisEnd: Point, erase: boolean) {
  if (!selected.size) throw new Error("Select geometry to mirror.");
  let copies: { id: string; newId?: string }[] = [];
  const changed = execute(() => {
    copies = [...selected].map(source => erase ? { id: source } : { id: source, newId: id("entity") });
    return { type: "mirror", copies, axisStart, axisEnd, erase };
  });
  if (!erase && changed) {
    selected = new Set(copies.map(copy => copy.newId!));
    updateSelection();
  }
  if (changed) setTool("select", false);
  message(changed ? "Selection mirrored." : "The selected geometry is unchanged by this mirror axis.");
}

/**
 * Open a solid preview. Opening it changes nothing; the dialog's Add to drawing stores the solid as
 * one undoable change, with its own copy of the profile taken now.
 */
function revolveProfile(sourceId: string | undefined, axisStart: Point, axisEnd: Point, angleDegrees: number) {
  if (sourceId === undefined && selected.size !== 1) throw new Error("Select one circle or closed polyline to revolve.");
  const wanted = sourceId ?? [...selected][0];
  const source = history.document.entities.find(entity => entity.id === wanted);
  if (!source) throw new Error("Specify the ID of a circle or closed polyline in this drawing.");
  if (source.kind !== "circle" && source.kind !== "polyline") throw new Error("Revolve needs a circle or a closed polyline as its profile.");
  const profile = solidProfileOf(source);
  revolveDialog.open({
    sourceId: source.id, shape: profile, axisStart, axisEnd, angleDegrees, units: history.document.units,
    add: () => {
      const solidId = commitSolid(() => ({
        kind: "revolve", id: id("solid"), layerId: history.document.activeLayerId, profile, axisStart, axisEnd, angleDegrees,
      }));
      message(`Solid ${solidId} added to the drawing. Undo removes it.`);
      return solidId;
    },
  });
  setTool("select", false);
  message(`Revolve preview opened for ${source.id}. Choose Add to drawing to store the solid.`);
}

function commitSolid(create: () => SolidFeature): string {
  let solid: SolidFeature | undefined;
  execute(() => ({ type: "add-solid", solid: solid = create() }));
  return solid!.id;
}

let renderedSolids: readonly SolidFeature[] | undefined;

function renderSolids() {
  const { solids } = history.document;
  if (solids === renderedSolids) return;
  renderedSolids = solids;
  if (!solids.length) {
    solidPanel.textContent = "No solids. Revolve a closed profile, then choose Add to drawing.";
    return;
  }
  solidPanel.replaceChildren(...solids.map(solid => {
    const row = document.createElement("div");
    row.className = "solid-row";
    row.dataset.testid = `solid-row-${solid.id}`;
    const label = document.createElement("span");
    label.textContent = `${solid.id} · revolve ${solid.angleDegrees}° · ${solid.profile.kind === "circle" ? "circle" : "polyline"}`;
    const view = document.createElement("button");
    view.type = "button";
    view.textContent = "View";
    view.dataset.testid = `solid-open-${solid.id}`;
    view.title = `Rebuild and view solid ${solid.id}`;
    view.addEventListener("click", () => run(() => revolveDialog.open({
      sourceId: solid.id, shape: solid.profile, axisStart: solid.axisStart, axisEnd: solid.axisEnd,
      angleDegrees: solid.angleDegrees, units: history.document.units, stored: true,
    })));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Delete";
    remove.dataset.testid = `solid-delete-${solid.id}`;
    remove.title = `Delete solid ${solid.id}`;
    remove.addEventListener("click", () => run(() => {
      if (execute({ type: "delete-solid", ids: [solid.id] })) message(`Solid ${solid.id} deleted. Undo restores it.`);
    }));
    row.append(label, view, remove);
    return row;
  }));
}

/** Stored solids have no 2D output yet; every 2D export says so rather than dropping them silently. */
function omittedSolidsNote(drawing: CadDocument, target: string) {
  const count = drawing.solids.length;
  return count ? ` ${count} stored ${count === 1 ? "solid is" : "solids are"} not included in ${target} output. Native save keeps ${count === 1 ? "it" : "them"}.` : "";
}

function deleteSelection() {
  if (!selected.size) return;
  execute({ type: "delete", ids: [...selected] });
  message("Selection deleted.");
}

function applyBreak(source: string, first: Point, second?: Point) {
  const result = reserveDocumentIds(() => history.breakEntity(source, first, second, () => id("entity")));
  if (result.changed) {
    selected.delete(source);
    for (const id of result.pieceIds) selected.add(id);
    setTool("select", false);
    render();
  } else if (isBreakTool(tool)) setTool("select", false);
  const summary = !result.changed ? "The break is at an existing endpoint." : result.pieceIds.length
    ? `Break left ${result.pieceIds.length} ${result.pieceIds.length === 1 ? "piece" : "pieces"}.`
    : "Break removed the entire object.";
  const losses = splineEdgeLoss(result);
  message([`${summary} Projected ${result.projectedPoints.map(formatPoint).join(" → ")}.`, ...losses,
    ...(losses.length ? ["Undo restores the original spline data."] : [])].join(" "));
}

function pickBreak(event: PointerEvent, position: Point) {
  if (!breakDraft) {
    const targetId = entityAt(event);
    const target = history.document.entities.find(item => item.id === targetId);
    if (target?.kind === "insert") throw new Error("Explode the block instance before Break.");
    if (!target || !["line", "arc", "circle", "polyline", "spline", "ellipse"].includes(target.kind)) {
      throw new Error("Pick a line, arc, circle, polyline, ellipse or spline.");
    }
    if (tool === "breakatpoint" && (target.kind === "circle" || (target.kind === "ellipse" && isFullEllipse(target)) || (target.kind === "polyline" && target.closed) || (target.kind === "spline" && target.form !== "open"))) {
      throw new Error("Break at Point requires an open line, arc, polyline, elliptical arc or spline.");
    }
    const first = tool === "break" ? { pick: position, projected: projectBreakPoint(target, position) } : undefined;
    breakDraft = { id: target.id, serial: history.changeSerial, first };
  } else if (breakDraft.replaceFirst) {
    const target = history.document.entities.find(item => item.id === breakDraft!.id);
    if (!target || target.kind === "insert") throw new Error("Choose a primitive Break target.");
    const projected = projectBreakPoint(target, position);
    breakDraft = { ...breakDraft, first: { pick: position, projected }, replaceFirst: false };
  } else {
    const first = breakDraft.first?.pick;
    applyBreak(breakDraft.id, first ?? position, first ? position : undefined);
    return;
  }
  renderViewport();
  message(breakDraft.first ? `First point ${formatPoint(breakDraft.first.projected)}. ${instructions()}` : instructions());
}

type JoinReport = Pick<ReturnType<History["joinEntities"]>, "skipped" | "lostDormantBulges" | "lostDormantWidths" | "lostActiveWidths" | "lostSplineData" | "planeNormalConflict">;

function reportJoin(summary: string, result: JoinReport) {
  const skips = result.skipped.map(({ id, reason }) => `Skipped ${id}. ${reason}`);
  const dormant = result.lostDormantBulges.map(({ id, bulge }) => `Dormant terminal bulge ${bulge} on ${id} had no terminal role in the joined path.`);
  const widths = result.lostDormantWidths.map(({ id, width }) =>
    `Dormant terminal widths ${width.start} → ${width.end} on ${id} had no terminal role in the joined path.`);
  const active = (result.lostActiveWidths ?? []).map(({ id, widths: segments }) =>
    `Join kept only the centerline of ${id}, omitting widths on ${segments.length} ${segments.length === 1 ? "segment" : "segments"}.`);
  const splineData = (result.lostSplineData ?? []).map(({ id, authoredFit, importedFit, knotTolerance, controlTolerance }) => {
    const names = [authoredFit ? "authored fit data" : "", importedFit ? "imported fit data" : "",
      knotTolerance !== undefined ? "knot tolerance" : "", controlTolerance !== undefined ? "control tolerance" : ""].filter(Boolean);
    return `Join omitted ${names.join(", ")} from ${id}.`;
  });
  const normals = result.planeNormalConflict?.length
    ? [`Join omitted conflicting plane normals from ${result.planeNormalConflict.map(item => item.id).join(", ")}.`] : [];
  message([summary, ...skips, ...dormant, ...widths, ...active, ...splineData, ...normals].join(" "));
}

function updateAfterJoin(consumed: ReadonlySet<string>, outputs: readonly string[]) {
  selected = new Set([...selected].filter(id => !consumed.has(id)));
  for (const output of outputs) selected.add(output);
  setTool("select", false);
  render();
}

function applyJoin(source: string, candidates: readonly string[], close = false) {
  const sourceKind = history.document.entities.find(item => item.id === source)?.kind;
  const result = history.joinEntities(source, candidates, close);
  if (result.changed) updateAfterJoin(new Set(result.consumedIds), [source]);
  const count = result.consumedIds.length;
  const summary = close ? (sourceKind === "ellipse" ? "Source elliptical arc closed into a full ellipse." : "Source arc closed into a circle.") : count
    ? `Joined ${count} ${count === 1 ? "object" : "objects"} to ${source}.`
    : "No compatible objects joined.";
  reportJoin(summary, result);
}

function joinMultipleSelection() {
  if (selected.size < 2) throw new Error("Select at least two objects to join.");
  const result = history.joinMultiple([...selected]);
  if (result.changed) {
    updateAfterJoin(new Set(result.groups.flatMap(group => group.consumedIds)), result.groups.map(group => group.outputId));
  }
  const count = result.groups.length;
  reportJoin(count ? `Joined ${count} selected ${count === 1 ? "group" : "groups"}.` : "No selected groups joined.", result);
}

function explodeSelection() {
  if (!selected.size) throw new Error("Select one or more polylines to explode.");
  const sourceKinds = new Map(history.document.entities.map(item => [item.id, item.kind]));
  const result = reserveDocumentIds(() => history.explodeEntities([...selected], () => id("entity")));
  if (result.changed) {
    cornerFirst = undefined;
    selected = new Set([...result.pieceIds, ...result.skipped.map(item => item.id)]);
    render();
  }
  const onlyPolylines = result.explodedIds.every(id => sourceKinds.get(id) === "polyline");
  const onlyBlocks = result.explodedIds.every(id => sourceKinds.get(id) === "insert");
  const noun = onlyPolylines ? "polyline" : onlyBlocks ? "block instance" : "object";
  const summary = result.changed
    ? `Exploded ${result.explodedIds.length} ${noun}${result.explodedIds.length === 1 ? "" : "s"} into ${result.pieceIds.length} pieces.`
    : "No polylines to explode. Block instances can also be exploded.";
  const skippedCounts = new Map<Entity["kind"], number>();
  for (const { kind } of result.skipped) skippedCounts.set(kind, (skippedCounts.get(kind) ?? 0) + 1);
  const skipped = [...skippedCounts].map(([kind, count]) => `${count} ${kind}${count === 1 ? "" : "s"}`);
  message(skipped.length ? `${summary} Skipped ${skipped.join(", ")}.` : summary);
}

function createText(position: Point, height: number, rotation: number, content: string) {
  appendShape({ kind: "text", position, height, rotation: normalizeAngle(rotation), text: content, fontId: CAD_TEXT_FONT, handedness: 1 });
  setTool("select", false);
  message("Text created.");
}

function applyGeometry(item: Entity, geometry: Shape | InsertShape, label = "Geometry") {
  if (!selected.has(item.id) || !history.document.entities.includes(item)) throw new Error("The selection changed. Edit the current Properties fields.");
  const changed = execute({ type: "edit-geometry", id: item.id, geometry });
  const notice = changed && item.kind === "spline" && geometry.kind === "spline" ? splineEditNotice(item, geometry) : undefined;
  message(notice ? `${label} updated. ${notice} Undo restores the original.`
    : changed ? `${label} updated.` : `${label} is unchanged.`);
}

function editText(content: string) {
  const item = selected.size === 1 ? history.document.entities.find(candidate => selected.has(candidate.id)) : undefined;
  if (!item || item.kind !== "text") throw new Error("Select one text entity to edit.");
  applyGeometry(item, { ...item, text: content }, "Text");
}

function splineEdgeLoss(loss: ReturnType<typeof removedSplineEdgeData>): string[] {
  return [loss.removedFitData ? "Spline fit data was removed." : "",
    loss.removedExchangeTolerances ? "Imported control or knot tolerance was removed." : ""].filter(Boolean);
}

function reportEdgeChange(target: Entity | undefined, changed: boolean, summary: string) {
  const losses = changed && target?.kind === "spline" ? splineEdgeLoss(removedSplineEdgeData(target)) : [];
  message([summary, ...losses, ...(losses.length ? ["Undo restores the original spline data."] : [])].join(" "));
}

function trimTarget(targetId: string, boundaryIds: readonly string[], pick: Point) {
  const source = history.document.entities.find(item => item.id === targetId);
  const changed = execute(() => ({ type: "trim", targetId, boundaryIds, pick, splitId: id("entity") }));
  reportEdgeChange(source, changed, "Target trimmed.");
}

function extendTarget(targetId: string, boundaryIds: readonly string[], endpoint: ExtendEndpoint) {
  const source = history.document.entities.find(item => item.id === targetId);
  const changed = execute({ type: "extend", targetId, boundaryIds, endpoint });
  reportEdgeChange(source, changed, "Target extended.");
}

function editEdgeFromPointer(operation: "trim" | "extend", event: PointerEvent, position: Point) {
  const targetId = entityAt(event);
  if (!targetId) throw new Error("Pick the visible target geometry.");
  const boundaryIds = [...selected];
  if (operation === "trim") {
    trimTarget(targetId, boundaryIds, position);
  } else {
    const target = history.document.entities.find(item => item.id === targetId);
    if (!target) throw new Error("The target no longer exists.");
    if (target.kind === "insert") throw new Error("Explode the block instance before Extend.");
    extendTarget(targetId, boundaryIds, chooseExtendEndpoint(target, position));
  }
}

function offsetGapMode(value: string): OffsetGapMode {
  if (value === "0" || value === "1" || value === "2") return Number(value) as OffsetGapMode;
  throw new Error("Choose Offset gap 0 (sharp), 1 (fillet), or 2 (chamfer).");
}

function offsetInstructions(): string {
  if (offsetDraft?.position.choices) return "Offset · Pick one of the new contours to continue the chain.";
  if (!offsetDraft?.position.sourceId && (offsetDraft || selected.size !== 1)) return "Offset · Pick a source object.";
  return offsetMode.value === "through" ? "Offset · Specify a through point."
    : "Offset · Enter a distance and click the side for the new geometry.";
}

function updateOffsetControls() {
  offsetDistance.parentElement!.hidden = offsetMode.value === "through";
  offsetUndo.disabled = !offsetDraft?.prior.length || !history.canUndo;
}

function offsetTarget(targetId: string, request: OffsetRequest, options: OffsetOptions = {}) {
  return reserveDocumentIds(() => history.offsetEntityRequest(targetId, request, () => id("entity"), options));
}

function offsetStatus(count: number): string {
  return count === 1 ? "Offset created." : count > 1 ? `Offset created ${count} contours.`
    : "The offset leaves no contours. The source is unchanged.";
}

function offsetSelection(position: OffsetPosition) {
  selected = new Set(position.choices ?? (position.sourceId ? [position.sourceId] : []));
}

function startOffsetDraft(): OffsetDraft {
  return offsetDraft ??= {
    position: { sourceId: selected.size === 1 ? [...selected][0] : undefined, revision: history.revision },
    prior: [], serial: history.changeSerial,
  };
}

function chooseOffsetSource(sourceId: string | undefined) {
  const draft = startOffsetDraft();
  const choices = draft.position.choices;
  if (!sourceId || (choices && !choices.includes(sourceId))) throw new Error(offsetInstructions());
  const source = visibleEntities(history.document).find(entity => entity.id === sourceId);
  if (!source || !["line", "arc", "circle", "polyline"].includes(source.kind)) {
    throw new Error("Pick a visible line, arc, circle or polyline to offset.");
  }
  draft.position = { sourceId, revision: history.revision };
  offsetSelection(draft.position);
  updateSelection();
  message(offsetInstructions());
}

function offsetAtPoint(pick: Point) {
  const draft = startOffsetDraft();
  const prior = draft.position;
  if (!prior.sourceId) throw new Error(offsetInstructions());
  const request: OffsetRequest = offsetMode.value === "through" ? { kind: "through", point: pick }
    : { kind: "distance", distance: scalar(offsetDistance.value.trim()), side: pick };
  const { changed, outputIds } = offsetTarget(prior.sourceId, request, {
    gapMode: offsetGapMode(offsetGap.value), eraseSource: offsetErase.checked,
    layer: offsetLayer.value === "current" ? "current" : "source",
  });
  if (changed) {
    draft.prior.push(prior);
    const discarded = draft.prior.length - history.undoDepth;
    if (discarded > 0) draft.prior.splice(0, discarded);
    draft.serial = history.changeSerial;
    draft.position = {
      sourceId: offsetMultiple.checked ? outputIds.length === 1 ? outputIds[0] : undefined
        : offsetErase.checked ? undefined : prior.sourceId,
      choices: offsetMultiple.checked && outputIds.length > 1 ? outputIds : undefined,
      revision: history.revision,
    };
    offsetSelection(draft.position);
    updateOffsetControls();
    render();
  }
  const status = offsetStatus(outputIds.length);
  message(changed && (offsetMultiple.checked || offsetErase.checked) ? `${status} ${offsetInstructions()}` : status);
}

function undoOffsetStep() {
  const draft = offsetDraft;
  const previous = draft?.prior.at(-1);
  if (!draft || !previous || draft.serial !== history.changeSerial || !history.undo(draft.position.revision)) {
    throw new Error("There is no retained Offset step to undo.");
  }
  draft.prior.pop();
  draft.position = previous;
  draft.serial = history.changeSerial;
  offsetSelection(previous);
  updateOffsetControls();
  render();
  message(`Offset undone. ${offsetInstructions()}`);
}

function finishOffset() {
  setTool("select", false);
  message("Offset finished.");
}

function offsetCommand(tokens: ReturnType<typeof tokenizeCommand>) {
  const syntax = "Use offset targetId distance|through P [0|1|2] [erase] [source|current].";
  const subcommand = !tokens[0].quoted ? tokens[0].value.toLowerCase() : undefined;
  if (tokens.length === 1 && (subcommand === "undo" || subcommand === "exit" || subcommand === "multiple")) {
    if (subcommand === "multiple") {
      if (tool !== "offset") setTool("offset", false);
      offsetMultiple.checked = true;
      message(offsetInstructions());
    } else {
      if (tool !== "offset") throw new Error("There is no active Offset workflow.");
      if (subcommand === "undo") undoOffsetStep();
      else finishOffset();
    }
    return;
  }
  if (tokens.length === 2 && (subcommand === "choose" || subcommand === "next")) {
    if (tool !== "offset") throw new Error("Choose Offset first.");
    if (subcommand === "choose") chooseOffsetSource(tokens[1].value);
    else {
      if (tokens[1].quoted) throw new Error("Use offset next P.");
      offsetAtPoint(resolvePoint(tokens[1].value));
    }
    return;
  }
  if (tokens.length < 3 || tokens.slice(1).some(token => token.quoted)) throw new Error(syntax);
  const [target, mode, point, ...flags] = tokens;
  const options: { gapMode?: OffsetGapMode; eraseSource?: boolean; layer?: OffsetOptions["layer"] } = {};
  for (const { value } of flags) {
    const flag = value.toLowerCase();
    if (options.gapMode === undefined && (flag === "0" || flag === "1" || flag === "2")) options.gapMode = offsetGapMode(flag);
    else if (options.eraseSource === undefined && flag === "erase") options.eraseSource = true;
    else if (!options.layer && (flag === "source" || flag === "current")) options.layer = flag;
    else throw new Error(syntax);
  }
  const pick = resolvePoint(point.value);
  const request: OffsetRequest = mode.value.toLowerCase() === "through" ? { kind: "through", point: pick }
    : { kind: "distance", distance: scalar(mode.value), side: pick };
  const { changed, outputIds } = offsetTarget(target.value, request, options);
  if (changed) render();
  message(offsetStatus(outputIds.length));
}

function applyCorner(operation: CornerOperation, first: CornerOperand, second: CornerOperand, trim: boolean) {
  const changed = commitCommands(() => {
    const facts = { firstId: first.id, secondId: second.id, firstPick: first.pick, secondPick: second.pick, trim, joinId: id("entity") };
    return operation.kind === "fillet" ? { ...facts, type: "fillet", radius: operation.radius }
      : { ...facts, type: "chamfer", firstDistance: operation.firstDistance, secondDistance: operation.secondDistance };
  });
  cornerFirst = undefined;
  if (changed) render();
  else renderViewport();
  message(changed ? `${operation.kind === "fillet" ? "Fillet" : "Chamfer"} applied.` : "The corner geometry is unchanged.");
}

function applyPolylineCorner(sourceId: string, operation: CornerOperation, selection: PolylineCornerSelection, trim: boolean) {
  const result = reserveDocumentIds(() => history.applyPolylineCorners(sourceId, operation, selection, trim, () => id("entity")));
  cornerFirst = undefined;
  if (result.changed) render();
  else renderViewport();
  const vertex = result.applied[0];
  const status = result.applied.length ? `${result.applied.length} polyline ${result.applied.length === 1 ? "corner" : "corners"} applied.` +
    (selection !== "all" ? ` Vertex ${vertex}.` : "") :
    "The polyline geometry is unchanged.";
  const skipped = result.skipped.slice(0, 8).map(({ vertex, reason }) => `Vertex ${vertex}: ${reason}`);
  if (result.skipped.length > skipped.length) skipped.push(`And ${result.skipped.length - skipped.length} more skipped.`);
  message([status, ...skipped].join(" "));
}

function pickPolylineCorner(operation: CornerOperation, event: PointerEvent, position: Point) {
  const targetId = entityAt(event);
  const polylines = visibleEntities(history.document).filter(item => item.kind === "polyline");
  if (cornerScope.value === "all") {
    const target = polylines.find(item => item.id === targetId);
    if (!target) throw new Error("Pick a visible polyline.");
    applyPolylineCorner(target.id, operation, "all", cornerTrim.checked);
    return;
  }
  const hitArc = operation.kind === "fillet"
    ? (event.target as Element).closest<SVGElement>("[data-rounded-corner-vertex]")
    : undefined;
  if (targetId && hitArc) {
    applyPolylineCorner(targetId, operation, Number(hitArc.dataset.roundedCornerVertex), cornerTrim.checked);
    return;
  }
  let nearest: { id: string; vertex: number } | undefined;
  let distance = 12 / scale;
  // Prefer the hit polyline when the pointer is on its stroke.
  for (const item of polylines) {
    if (targetId && item.id !== targetId) continue;
    for (const [index, vertex] of item.vertices.entries()) {
      const candidate = Math.hypot(vertex.point.x - position.x, vertex.point.y - position.y);
      if (candidate < distance) {
        distance = candidate;
        const rounded = operation.kind === "fillet" ? roundedCornerAtVertex(item, index) : undefined;
        nearest = { id: item.id, vertex: (rounded ?? index) + 1 };
      }
    }
  }
  if (!nearest) throw new Error("Pick near a visible polyline vertex.");
  applyPolylineCorner(nearest.id, operation, nearest.vertex, cornerTrim.checked);
}

function pickCorner(kind: "fillet" | "chamfer", event: PointerEvent, position: Point) {
  if ((event.target as Element).closest('[data-kind="insert"]')) throw new Error("Explode the block instance before editing its corners.");
  const parameters = (): CornerOperation => kind === "fillet" ? { kind, radius: scalar(filletRadius.value.trim()) } :
    { kind, firstDistance: scalar(chamferFirstDistance.value.trim()), secondDistance: scalar(chamferSecondDistance.value.trim()) };
  if (cornerScope.value !== "lines") {
    pickPolylineCorner(parameters(), event, position);
    return;
  }
  const targetId = entityAt(event);
  const target = history.document.entities.find(item => item.id === targetId);
  if (!target || target.kind !== "line") throw new Error("Pick a visible straight line.");
  const operand: CornerOperand = { id: target.id, pick: { point: position } };
  if (!cornerFirst) {
    cornerFirst = operand;
    renderViewport();
    message(instructions());
    return;
  }
  applyCorner(parameters(), cornerFirst, operand, cornerTrim.checked);
}

function cornerTrimMode(source = "trim") {
  const mode = source.toLowerCase();
  if (mode !== "trim" && mode !== "no-trim") throw new Error("Choose trim or no-trim.");
  return mode === "trim";
}

function retainedEndpoint(source: string): CornerEnd {
  const endpoint = source.toLowerCase();
  if (endpoint !== "start" && endpoint !== "end") throw new Error("Choose the retained start or end endpoint.");
  return endpoint;
}

function updateArcControls() {
  html("arc-settings").hidden = tool !== "arc";
  html("arc-numeric-settings").hidden = Boolean(continuationDraft) || !numericArcMode();
  arcClockwise.parentElement!.hidden = Boolean(continuationDraft) || (arcMode() !== "center" && arcMode() !== "radius");
  const labels = {
    center: "Arc value", "3p": "Arc value", angle: "Included angle (degrees)", chord: "Signed chord length",
    radius: "Signed radius", "end-angle": "Included angle (degrees)", tangent: "Tangent heading (degrees from +X)",
  };
  html("arc-value-label").textContent = labels[arcMode()];
}

function previewTangentHeading(preview: Element, construction: ArcConstruction) {
  if (construction.initialTangent) previewDirectedGuide(preview, construction.logicalStart, construction.initialTangent, "arc-tangent-guide");
}

function previewDirectedGuide(preview: Element, anchor: Point, tangent: Point, testId: string) {
  const { x, y: worldY } = tangent;
  const y = -worldY;
  const start = toScreen(anchor);
  if (!Number.isFinite(start.x) || !Number.isFinite(start.y)) return;
  const at = (along: number, across: number) => `${start.x + x * along - y * across},${start.y + y * along + x * across}`;
  preview.append(svg("path", {
    d: `M${at(2, 0)} L${at(26, 0)} M${at(19, -4)} L${at(26, 0)} L${at(19, 4)}`,
    class: "preview-geometry", "data-testid": testId,
  }));
}

function arcAtPoint(point: Point) {
  const [a, b] = points;
  return arcMode() === "3p" ? arcConstruction({ kind: "3p", start: a, through: b, end: point }) :
    arcConstruction({ kind: "center", center: a, start: b, endDirection: point, clockwise: arcClockwise.checked });
}

function arcAtValue(value: number) {
  const [a, b] = points;
  if (!a || !b) throw new Error(endpointArcMode() ? "Pick the arc start and end points first." : "Pick the arc center and start point first.");
  switch (arcMode()) {
    case "radius": return arcConstruction({ kind: "radius", start: a, end: b, radius: value, clockwise: arcClockwise.checked });
    case "end-angle": return arcConstruction({ kind: "end-angle", start: a, end: b, angle: value });
    case "tangent": return arcConstruction({ kind: "tangent", start: a, end: b, direction: value });
    case "angle": return arcConstruction({ kind: "angle", center: a, start: b, angle: value });
    default: return arcConstruction({ kind: "chord", center: a, start: b, chord: value });
  }
}

function finishArc(construction: ArcConstruction) {
  appendShape(construction.arc, construction.signedSweep < 0);
  message("Arc created.");
}

function arcFromCommand(args: readonly string[], reference: Point | undefined): ArcConstruction {
  const mode = args[0]?.toLowerCase();
  if (mode === "3p" && args.length === 4) {
    const [start, through, end] = resolvePoints(args.slice(1), reference);
    return arcConstruction({ kind: "3p", start, through, end });
  }
  if (mode === "center" && (args.length === 4 || args.length === 5)) {
    const side = args[4]?.toLowerCase();
    if (side !== undefined && side !== "cw" && side !== "ccw") throw new Error("Use ccw or cw for arc direction.");
    const [center, start, endDirection] = resolvePoints(args.slice(1, 4), reference);
    return arcConstruction({ kind: "center", center, start, endDirection, clockwise: side === "cw" });
  }
  if ((mode === "angle" || mode === "chord") && args.length === 4) {
    const [center, start] = resolvePoints(args.slice(1, 3), reference);
    const value = scalar(args[3]);
    return arcConstruction(mode === "angle" ? { kind: "angle", center, start, angle: value } :
      { kind: "chord", center, start, chord: value });
  }
  if (mode === "radius" && (args.length === 4 || args.length === 5)) {
    const side = args[4]?.toLowerCase();
    if (side !== undefined && side !== "cw" && side !== "ccw") throw new Error("Use ccw or cw for arc direction.");
    const [start, end] = resolvePoints(args.slice(1, 3), reference);
    return arcConstruction({ kind: "radius", start, end, radius: scalar(args[3]), clockwise: side === "cw" });
  }
  if ((mode === "end-angle" || mode === "tangent") && args.length === 4) {
    const [start, end] = resolvePoints(args.slice(1, 3), reference);
    const value = scalar(args[3]);
    return arcConstruction(mode === "end-angle" ? { kind: "end-angle", start, end, angle: value } :
      { kind: "tangent", start, end, direction: value });
  }
  if (args.length === 4 && isPointToken(args[0])) {
    const arc = arcFromAngles(resolvePoint(args[0], reference), scalar(args[1]), scalar(args[2]), scalar(args[3]));
    return { arc, logicalStart: arcPointAt(arc, 0), logicalEnd: arcPointAt(arc, 1), signedSweep: arc.sweepAngle };
  }
  throw new Error("Use arc C R START END, arc 3p P1 P2 P3, arc center C S D [ccw|cw], arc angle C S INCLUDED, arc chord C S LENGTH, arc radius S E SIGNED_R [ccw|cw], arc end-angle S E INCLUDED or arc tangent S E DIRECTION_DEG.");
}

function updateRectangleControls() {
  html("rectangle-settings").hidden = tool !== "rectangle";
  const dimensions = rectangleMode.value === "dimensions";
  const area = rectangleMode.value === "area";
  rectangleLength.parentElement!.hidden = !dimensions && !(area && rectangleKnownSide.value === "length");
  rectangleWidth.parentElement!.hidden = !dimensions && !(area && rectangleKnownSide.value === "width");
  rectangleArea.parentElement!.hidden = !area;
  rectangleKnownSide.parentElement!.hidden = !area;
  rectangleRadius.parentElement!.hidden = rectangleCorner.value !== "fillet";
  rectangleChamferX.parentElement!.hidden = rectangleCorner.value !== "chamfer";
  rectangleChamferY.parentElement!.hidden = rectangleCorner.value !== "chamfer";
}

function numericDraftField(input: HTMLInputElement): number {
  try { return scalar(input.value.trim()); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new GeometryDomainError(error.message);
  }
}

function rectangleAtPoint(first: Point, pick: Point) {
  const rotation = numericDraftField(rectangleRotation);
  const corner: RectangleCorner = rectangleCorner.value === "fillet" ? { kind: "fillet", radius: numericDraftField(rectangleRadius) }
    : rectangleCorner.value === "chamfer" ? { kind: "chamfer", dx: numericDraftField(rectangleChamferX), dy: numericDraftField(rectangleChamferY) }
    : { kind: "sharp" };
  if (rectangleMode.value === "corners") return rectangleConstruction(first, { kind: "corners", opposite: pick }, { rotation, corner });
  const quadrant = rectanglePlacementQuadrant(first, pick, rotation);
  const knownSide = rectangleKnownSide.value === "width" ? "width" : "length";
  const definition: RectangleDefinition = rectangleMode.value === "area"
    ? { kind: "area", area: numericDraftField(rectangleArea), knownSide, size: numericDraftField(knownSide === "length" ? rectangleLength : rectangleWidth) }
    : { kind: "dimensions", length: numericDraftField(rectangleLength), width: numericDraftField(rectangleWidth) };
  return rectangleConstruction(first, definition, { rotation, corner, quadrant });
}

function rectangleFromCommand(args: readonly string[], reference: Point | undefined) {
  const mode = args[0]?.toLowerCase();
  const syntax = "Use rectangle P1 P2, rectangle dimensions P1 LENGTH WIDTH or rectangle area P1 AREA length|width KNOWN.";
  let first: Point;
  let definition: RectangleDefinition;
  let index: number;
  if (mode === "dimensions" && args.length >= 4) {
    first = resolvePoint(args[1], reference);
    definition = { kind: "dimensions", length: scalar(args[2]), width: scalar(args[3]) };
    index = 4;
  } else if (mode === "area" && args.length >= 5) {
    const knownSide = args[3].toLowerCase();
    if (knownSide !== "length" && knownSide !== "width") throw new Error("Choose length or width as the known side.");
    first = resolvePoint(args[1], reference);
    definition = { kind: "area", area: scalar(args[2]), knownSide, size: scalar(args[4]) };
    index = 5;
  } else if (args.length >= 2 && isPointToken(args[0])) {
    const [a, b] = resolvePoints(args.slice(0, 2), reference);
    first = a;
    definition = { kind: "corners", opposite: b };
    index = 2;
  } else {
    throw new Error(syntax);
  }

  let rotation: number | undefined;
  let quadrant: RectangleQuadrant | undefined;
  let corner: RectangleCorner | undefined;
  while (index < args.length) {
    const option = args[index++].toLowerCase();
    const value = args[index++];
    switch (option) {
      case "rotation":
        if (rotation !== undefined || value === undefined) throw new Error("Specify rotation DEGREES once.");
        rotation = scalar(value);
        break;
      case "quadrant":
        if (definition.kind === "corners") throw new Error("Specify a quadrant only with dimensions or area.");
        if (quadrant !== undefined || (value !== "++" && value !== "+-" && value !== "-+" && value !== "--")) {
          throw new Error("Specify one quadrant from ++, +-, -+ or --.");
        }
        quadrant = value;
        break;
      case "fillet":
        if (corner || value === undefined) throw new Error("Choose one corner treatment using fillet RADIUS or chamfer DX DY.");
        corner = { kind: "fillet", radius: scalar(value) };
        break;
      case "chamfer":
        if (corner || value === undefined || args[index] === undefined) throw new Error("Choose one corner treatment using fillet RADIUS or chamfer DX DY.");
        corner = { kind: "chamfer", dx: scalar(value), dy: scalar(args[index++]) };
        break;
      default: throw new Error("Rectangle options are rotation DEGREES, quadrant ++|+-|-+|--, fillet RADIUS and chamfer DX DY.");
    }
  }
  const options: RectangleOptions = { rotation, quadrant, corner };
  return rectangleConstruction(first, definition, options).polyline;
}

function activeEllipseParameters() {
  return tool === "ellipticalarc" ? { startDegrees: scalar(ellipseStart.value), endDegrees: scalar(ellipseEnd.value) } : undefined;
}

function tangentOperand({ id, pick }: TangentOperand): TangencyPick {
  const item = visibleModelEntity(id);
  if (!item) throw new Error("Pick an existing visible line or circle.");
  if (item.kind !== "line" && item.kind !== "circle") throw new Error("Tangent Circle supports standalone lines and circles.");
  return { source: item, pick };
}

class TangentRadiusInputError extends Error {}

function solveTangentPicks(input: string) {
  const [first, second] = tangentPicks;
  if (!first || !second) throw new Error("Pick two visible lines or circles first.");
  let radius: number;
  try { radius = scalar(input.trim()); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new TangentRadiusInputError(error.message);
  }
  return tangentCircle(tangentOperand(first), tangentOperand(second), radius);
}

function pickTangentOperand(entityId: string | undefined, pick: Point) {
  if (!entityId) throw new Error("Pick a visible line or circle.");
  const operand = { id: entityId, pick };
  tangentOperand(operand);
  const count = tangentOperandCount();
  const previous = tangentPicks.slice(0, count - 1);
  if (previous.some(item => item.id === entityId)) throw new Error("Pick a different line or circle for the next source.");
  const next = [...previous, operand];
  if (count === 3 && next.length === 3) {
    tangentTriplePreview = threeTangentCircle(tangentOperand(next[0]), tangentOperand(next[1]), tangentOperand(next[2]));
  }
  tangentPicks = next;
  circleDraftRevision = history.revision;
  updateCoordinatePlaceholder();
  renderViewport();
  message(instructions());
}

function circleAtPoint(position: Point) {
  const [first, second] = points;
  switch (circleMode()) {
    case "radius": return circleFromRadius(first, distance(first, position));
    case "diameter": return circleFromDiameter(first, distance(first, position));
    case "2p": return circleFromDiameterEndpoints(first, position);
    case "3p": return circleThroughPoints(first, second, position);
    case "ttr":
    case "ttt": throw new Error("Pick the source line or circle strokes first.");
  }
}

function finishCircle(circle: ReturnType<typeof circleFromRadius>) {
  appendShape(circle);
  message("Circle created.");
}

function finishEllipse(minorRadius: number) {
  const ellipse = ellipseFromAxis(points[0], points[1], minorRadius, activeEllipseParameters());
  appendShape(ellipse);
  points = [];
  updateCoordinatePlaceholder();
  renderViewport();
  message(isFullEllipse(ellipse) ? "Ellipse created." : "Elliptical arc created.");
}

function continuationInstructions(draft: ContinuationDraft) {
  if (draft.tool === "arc") return "Arc · Specify an endpoint for the tangent arc.";
  return draft.frame.kind === "arc" ? "Line · Enter a positive tangent length in Coordinates." : "Line · Specify the next endpoint.";
}

function latestContinuationFrame() {
  const source = authoredContinuation.current(history.document);
  if (!source) throw new Error("Draw a line, open polyline or arc in this session before continuing.");
  return continuationFrame(source.entity, source.clockwise);
}

function beginContinuation(next: ContinuationTool) {
  const frame = latestContinuationFrame();
  setTool(next, false);
  continuationDraft = { tool: next, frame, serial: history.changeSerial };
  if (next === "line" && frame.kind !== "arc") points = [frame.point];
  updateArcControls();
  updateCoordinatePlaceholder();
  renderViewport();
  message(instructions());
}

function beginPolylineAtLatest() {
  if (polylineDraft) throw new Error("Finish or cancel the active polyline before reusing the latest endpoint.");
  const { point } = latestContinuationFrame();
  if (tool !== "polyline") setTool("polyline", false);
  pointInput(point);
}

function finishStagedTangentLine(source: string, draft: ContinuationDraft) {
  if (!source || isPointToken(source)) throw new Error(continuationInstructions(draft));
  const line = tangentLineFromVector(draft.frame.point, draft.frame.tangent, scalar(source));
  appendAuthoredShapes([line], false, false);
  lineRevisions.push(history.revision);
  continuationDraft = undefined;
  points = [line.start, line.end];
  updateCoordinatePlaceholder();
  render();
  message("Tangent line created.");
}

function continueFromCommand(target: ContinuationTool, args: readonly string[]) {
  if (args.length > 1) throw new Error(target === "arc" ? "Use arc continue [ENDPOINT]." : "Use line continue [ENDPOINT|LENGTH].");
  if (!args.length) {
    beginContinuation(target);
    return;
  }
  const frame = latestContinuationFrame();
  const input = args[0];
  if (target === "arc") {
    if (!isPointToken(input)) throw new Error("Arc continuation needs an endpoint.");
    finishArc(tangentArcFromVector(frame.point, resolvePoint(input, frame.point), frame.tangent));
  } else if (frame.kind === "arc") {
    if (isPointToken(input)) throw new Error("A line continuing from an arc needs a positive tangent length.");
    appendShape(tangentLineFromVector(frame.point, frame.tangent, scalar(input)));
  } else {
    if (!isPointToken(input)) throw new Error("A line continuing from a line or polyline needs an endpoint.");
    appendShape({ kind: "line", start: frame.point, end: resolvePoint(input, frame.point) });
  }
  setTool("select", false);
  message(target === "arc" ? "Arc created." : "Line created.");
}

function coordinate(source: string) {
  const draft = continuationDraft;
  if (!source && !points.length && !draft && (tool === "line" || tool === "arc")) {
    beginContinuation(tool);
    return;
  }
  if (draft?.tool === "arc") {
    if (!source || !isPointToken(source)) throw new Error(continuationInstructions(draft));
    pointInput(resolvePoint(source, draft.frame.point));
    return;
  }
  if (draft && draft.frame.kind === "arc") {
    finishStagedTangentLine(source, draft);
    return;
  }
  if (tool === "splinedit") {
    const draft = splineEditDraft;
    const item = activeSplineEditSource();
    if (!draft || !item) throw new Error("Pick a spline to edit.");
    if (!source) commitSplineEdit(draft.sourceId, splineEditOperation());
    else {
      const activePoints = splineEditPoints(item);
      previewSplineEdit(resolvePoint(source, activePoints[Math.min(draft.index, activePoints.length) - 1]));
    }
    return;
  }
  if (tool === "spline") {
    if (source === "u" || source === "undo") undoSplinePoint();
    else if (!source || source === "finish") finishSplineDraft();
    else if (source === "close") {
      if (splineFormInput.value === "open") splineFormInput.value = "periodic";
      updateSplineControls();
      finishSplineDraft();
    } else pointInput(resolvePoint(source, points.at(-1)));
    return;
  }
  if (tool === "polyline") {
    const path = polylineDraft?.path;
    if (source === "u" || source === "undo") undoPolylineSegment();
    else if (!source && !path) beginPolylineAtLatest();
    else if (source === "finish" || !source) finishPolyline("open");
    else if (source === "close" || source === "close-arc") finishPolyline(source === "close" ? "straight" : "tangent");
    else if (polylineMode.value === "line" && path && !isPointToken(source)) {
      appendPolylineSegment(path, { kind: "length", length: scalar(source) });
      updateCoordinatePlaceholder();
      renderPreview();
      message(polylineInstructions());
    } else pointInput(resolvePoint(source, path?.inputReference));
    return;
  }
  if (source === "finish" || source === "close" || (!source && tool === "line")) {
    if (tool === "line") finishLine(source === "close");
    else if (seriesMode() && source === "finish") finishDimensionSeries();
    else throw new Error("Choose Line, Polyline or a dimension series first.");
  } else if (source === "u" || source === "undo") {
    if (seriesMode()) undoDimensionSeriesRow();
    else if (tool === "line") undoLineSegment();
    else throw new Error("Choose Line or a dimension series to undo a row.");
  } else if (tangentMode()) {
    if (circleMode() === "ttt") throw new Error("Pick three visible source strokes and choose Create circle.");
    finishCircle(solveTangentPicks(source).circle);
  } else if (tool === "circle" && points.length && circleSizeMode() && !isPointToken(source)) {
    const construct = circleMode() === "diameter" ? circleFromDiameter : circleFromRadius;
    finishCircle(construct(points[0], scalar(source)));
  } else if (tool === "arc" && numericArcMode() && points.length === 2 && !isPointToken(source)) {
    finishArc(arcAtValue(scalar(source)));
  } else if (isEllipseTool(tool) && points.length === 2 && !isPointToken(source)) {
    finishEllipse(scalar(source));
  } else if (tool === "rotate" && points.length && !isPointToken(source)) {
    editSelection({ type: "rotate", base: points[0], angle: scalar(source) });
  } else if (tool === "scale" && points.length) {
    editSelection({ type: "scale", base: points[0], factor: scalar(source) });
  } else {
    const previous = tool === "dimension" && dimensionMode.value === "ordinate" && points.length === 2
      ? points[0] : points.at(-1);
    const jogOrigin = tool === "dimension" && dimensionMode.value === "jogged-radius" && points.length === 2 ? points[0] : undefined;
    pointInput(resolvePoint(source,dimensionSeries?.anchor ?? jogOrigin ?? curveDimensionDraft?.center ?? angularPickAnchor() ?? previous));
  }
}

function command(source: string) {
  const [nameToken, ...tokens] = tokenizeCommand(source);
  if (!nameToken) return;
  if (nameToken.quoted) throw new Error("Enter a command name before quoted text.");
  const name = nameToken.value;
  const keyword = name.toLowerCase();
  if (keyword === "convertpolyline" && tokens.length) {
    applyPolylineConversion(tokens[0].value, conversionFromCommand(tokens.slice(1)));
    return;
  }
  if (keyword === "splinedit" && tokens.length) {
    const item = history.document.entities.find(entity => entity.id === tokens[0].value);
    if (item?.kind !== "spline") throw new Error("Specify a spline entity ID.");
    commitSplineEdit(item.id, splineEditFromCommand(item, tokens.slice(1)));
    return;
  }
  if (keyword === "spline" && tokens.length) {
    appendShape(splineFromCommand(tokens));
    setTool("select", false);
    message("Spline created.");
    return;
  }
  if (isEllipseTool(keyword) && tokens.length) {
    if (tokens.length !== (keyword === "ellipse" ? 3 : 5) || tokens.some(token => token.quoted)) {
      throw new Error("Use ellipse C majorEndpoint minorRadius or ellipticalarc C majorEndpoint minorRadius startParamDeg endParamDeg.");
    }
    const [center, major] = resolvePoints(tokens.slice(0, 2).map(token => token.value));
    const parameters = keyword === "ellipticalarc"
      ? { startDegrees: scalar(tokens[3].value), endDegrees: scalar(tokens[4].value) } : undefined;
    appendShape(ellipseFromAxis(center, major, scalar(tokens[2].value), parameters));
    return;
  }
  if (keyword === "pfillet" || keyword === "pchamfer") {
    const size = keyword === "pfillet" ? 3 : 4;
    if (tokens.length < size || tokens.length > size + 1 || tokens.slice(1).some(token => token.quoted)) {
      throw new Error(keyword === "pfillet" ? "Use pfillet id vertex|all radius [trim|no-trim]." :
        "Use pchamfer id vertex|all d1 d2 [trim|no-trim].");
    }
    const mode = cornerTrimMode(tokens[size]?.value);
    const selection = tokens[1].value.toLowerCase() === "all" ? "all" : scalar(tokens[1].value);
    const operation: CornerOperation = keyword === "pfillet" ? { kind: "fillet", radius: scalar(tokens[2].value) } :
      { kind: "chamfer", firstDistance: scalar(tokens[2].value), secondDistance: scalar(tokens[3].value) };
    applyPolylineCorner(tokens[0].value, operation, selection, mode);
    return;
  }
  if (isCornerTool(keyword) && tokens.length) {
    const size = keyword === "fillet" ? 5 : 6;
    if (tokens.length < size || tokens.length > size + 1 || tokens.some((token, i) => token.quoted && i !== 0 && i !== 2)) {
      throw new Error(keyword === "fillet" ? "Use fillet id1 start|end id2 start|end radius [trim|no-trim]." :
        "Use chamfer id1 start|end id2 start|end d1 d2 [trim|no-trim].");
    }
    const trim = cornerTrimMode(tokens[size]?.value);
    const first = { id: tokens[0].value, pick: { endpoint: retainedEndpoint(tokens[1].value) } };
    const second = { id: tokens[2].value, pick: { endpoint: retainedEndpoint(tokens[3].value) } };
    const operation: CornerOperation = keyword === "fillet" ? { kind: keyword, radius: scalar(tokens[4].value) } :
      { kind: keyword, firstDistance: scalar(tokens[4].value), secondDistance: scalar(tokens[5].value) };
    applyCorner(operation, first, second, trim);
    return;
  }
  if (keyword === "block" || keyword === "redefine" || keyword === "insert") {
    const max = keyword === "block" ? 3 : keyword === "insert" ? 4 : 2;
    if (tokens.length < 2 || tokens.length > max || tokens.slice(1).some(token => token.quoted)) {
      throw new Error('Use block "name" P [keep|convert], redefine "name" P, or insert "name" P [degrees [scale]].');
    }
    const name = tokens[0].value;
    const position = resolvePoint(tokens[1].value);
    if (keyword === "block") {
      const mode = tokens[2]?.value.toLowerCase() ?? "convert";
      if (mode !== "keep" && mode !== "convert") throw new Error("Choose keep or convert for the block sources.");
      defineBlock(name, position, mode === "keep");
    } else if (keyword === "redefine") redefineBlock(namedBlock(name), position);
    else insertBlock(namedBlock(name), position, tokens[2] ? scalar(tokens[2].value) : 0, tokens[3] ? scalar(tokens[3].value) : 1);
    return;
  }
  if (keyword === "dimbaseline" || keyword === "dimcontinue") {
    const baseline = keyword === "dimbaseline";
    const syntax = baseline
      ? "Use dimbaseline ID first|second SPACING [P] [properties inherit|current] [side auto|positive|negative]."
      : "Use dimcontinue ID first|second [P] [properties inherit|current].";
    if (tokens.length < (baseline ? 3 : 2) || tokens.slice(1).some(token => token.quoted)) throw new Error(syntax);
    const endpoint = chooseSeriesEndpoint(tokens[1].value.toLowerCase());
    const spacing = baseline ? scalar(tokens[2].value) : undefined;
    if (spacing !== undefined && !(spacing > 0)) throw new Error("Baseline spacing must be positive and finite.");
    let properties: DimensionSeriesProperties | undefined;
    let side: DimensionSeriesSide | undefined;
    let point: string | undefined;
    for (let index=baseline ? 3 : 2;index<tokens.length;index++) {
      const token = tokens[index].value;
      const option = token.toLowerCase();
      if (option === "properties" && properties === undefined && index+1 < tokens.length) {
        properties = chooseSeriesProperties(tokens[++index].value.toLowerCase());
      } else if (baseline && option === "side" && side === undefined && index+1 < tokens.length) {
        side = chooseSeriesSide(tokens[++index].value.toLowerCase());
      } else if (point === undefined && isPointToken(token)) point = token;
      else throw new Error(syntax);
    }
    const mode = baseline ? "baseline" : "continued";
    const draft = new LinearDimensionSeries(history,mode,tokens[0].value,endpoint);
    const capHeight = tool === "dimension" ? dimensionHeight.value : defaultCapHeight();
    if (point !== undefined) {
      const originalSerial = history.changeSerial;
      draft.add(resolvePoint(point,draft.anchor),id("entity"),{
        properties:properties ?? "inherit",spacing,side,
        textHeight:properties === "current" ? scalar(capHeight) : undefined,
      });
      if (history.changeSerial !== originalSerial) authoredContinuation.clear();
    }
    dimensionMode.value = mode;
    setTool("dimension",false);
    dimensionSeries = draft;
    dimensionHeight.value = capHeight;
    seriesEndpoint.value = endpoint;
    seriesProperties.value = properties ?? "inherit";
    seriesSide.value = side ?? "auto";
    if (spacing !== undefined) seriesSpacing.value = String(spacing);
    updateCoordinatePlaceholder();
    render();
    message(instructions());
    return;
  }
  if (keyword === "dimjogged") {
    const syntax = "Use dimjogged SOURCE_ID O P J HEIGHT [SEGMENT] [angle DEG].";
    if (tokens.length < 5 || tokens.length > 8 || tokens.slice(1).some(token => token.quoted)) throw new Error(syntax);
    let index = 5;
    let segment: number | undefined;
    let angle: number | undefined;
    if (tokens[index] && tokens[index].value.toLowerCase() !== "angle") segment = scalar(tokens[index++].value);
    if (tokens[index]) {
      if (tokens[index].value.toLowerCase() !== "angle" || index+2 !== tokens.length) throw new Error(syntax);
      angle = scalar(tokens[index+1].value);
    }
    const {source,center} = curvedDimensionPick(tokens[0].value,segment);
    const origin = resolvePoint(tokens[1].value,center);
    addJoggedRadiusDimension(source,origin,resolvePoint(tokens[2].value,center),resolvePoint(tokens[3].value,origin),scalar(tokens[4].value),angle);
    return;
  }
  if (keyword === "dimarc") {
    const syntax = "Use dimarc SOURCE_ID P HEIGHT [SEGMENT] [partial T1 T2] [symbol before|above|none].";
    if (tokens.length < 3 || tokens.slice(1).some(token => token.quoted)) throw new Error(syntax);
    let index = 3;
    let segment: number | undefined;
    let span: ArcLengthSpan | undefined;
    let symbol: ArcLengthSymbol | undefined;
    const option = () => tokens[index]?.value.toLowerCase();
    if (tokens[index] && option() !== "partial" && option() !== "symbol") segment = scalar(tokens[index++].value);
    while (index < tokens.length) {
      const keyword = option();
      index++;
      if (keyword === "partial" && span === undefined && index+1 < tokens.length) {
        span = {start:scalar(tokens[index].value),end:scalar(tokens[index+1].value)};
        index += 2;
      } else if (keyword === "symbol" && symbol === undefined && index < tokens.length) {
        symbol = parseArcLengthSymbol(tokens[index++].value.toLowerCase());
      } else throw new Error(syntax);
    }
    const {source,center} = curvedDimensionPick(tokens[0].value,segment,false);
    if (source.kind === "circle") throw new Error("Pick a finite curved source.");
    addArcLengthDimension(source,resolvePoint(tokens[1].value,center),scalar(tokens[2].value),span,symbol);
    return;
  }
  if (keyword === "dimordinate") {
    const axis = tokens[0]?.value.toLowerCase();
    if (tokens.length !== 6 || tokens.some(token => token.quoted) || (axis !== "auto" && axis !== "x" && axis !== "y")) {
      throw new Error("Use dimordinate auto|x|y ORIGIN ROTATION FEATURE LEADER HEIGHT.");
    }
    const origin = resolvePoint(tokens[1].value);
    const feature = resolvePoint(tokens[3].value,origin);
    const leader = resolvePoint(tokens[4].value,feature);
    appendShape(ordinateDimensionFromPoints(axis,{origin,rotation:normalizeAngle(scalar(tokens[2].value)),handedness:1},
      feature,leader,scalar(tokens[5].value)));
    message("Ordinate dimension created.");
    return;
  }
  if (keyword === "dimangular") {
    const mode = tokens[0]?.quoted ? undefined : tokens[0]?.value.toLowerCase();
    if (mode === "circle") {
      if (tokens.length !== 6 || tokens.slice(2).some(token => token.quoted)) {
        throw new Error("Use dimangular circle ID FIRST_PICK SECOND P HEIGHT.");
      }
      const circle = activeAngularCircle(tokens[1].value);
      const pick = resolvePoint(tokens[2].value,circle.center);
      const second = resolvePoint(tokens[3].value,circle.center);
      const source: AngularCircleSource = {...angularCirclePick(circle,pick),second};
      addAngularDimension(source,resolvePoint(tokens[4].value,circle.center),scalar(tokens[5].value));
      return;
    }
    if (mode === "lines") {
      if (tokens.length < 5 || tokens.length > 7 || tokens.slice(3).some(token => token.quoted)) {
        throw new Error("Use dimangular lines ID1 ID2 P HEIGHT [SEGMENTS...].");
      }
      const operands = tokens.slice(1,3).map(token => visibleModelEntity(token.value));
      const count = operands.filter(item => item?.kind === "polyline").length;
      if (tokens.length !== 5+count) throw new Error("Specify one 1-based segment index for each polyline operand, in operand order.");
      let next = 5;
      const [first,second] = operands.map(item => pickedAngularLine(item,item?.kind === "polyline" ? scalar(tokens[next++].value) : undefined));
      const {source,vertex} = angularLinePair(first,second);
      addAngularDimension(source,resolvePoint(tokens[3].value,vertex),scalar(tokens[4].value));
      return;
    }
    if (tokens.length === 5 && !tokens.some(token => token.quoted)) {
      const [vertex,first,second,placement] = resolvePoints(tokens.slice(0,4).map(token => token.value));
      addAngularDimension({kind:"points",vertex,first,second},placement,scalar(tokens[4].value));
      return;
    }
    if ((tokens.length === 3 || tokens.length === 4) && !tokens.slice(1).some(token => token.quoted)) {
      const {source,center} = curvedDimensionPick(tokens[0].value,tokens[3] ? scalar(tokens[3].value) : undefined,false);
      if (source.kind === "circle") throw new Error("Angular source must be an arc.");
      addAngularDimension(source,resolvePoint(tokens[1].value,center),scalar(tokens[2].value));
      return;
    }
    throw new Error("Use dimangular V P1 P2 P HEIGHT or dimangular SOURCE_ID P HEIGHT [SEGMENT].");
  }
  if (keyword === "dimradius" || keyword === "dimdiameter") {
    if ((tokens.length !== 3 && tokens.length !== 4) || tokens.slice(1).some(token => token.quoted)) {
      throw new Error(`Use ${keyword} SOURCE_ID P HEIGHT [SEGMENT].`);
    }
    const source = curvedDimensionPick(tokens[0].value,tokens[3] ? scalar(tokens[3].value) : undefined);
    addRadialDimension(keyword === "dimradius" ? "radius" : "diameter",source.source,
      resolvePoint(tokens[1].value,source.center),scalar(tokens[2].value));
    return;
  }
  if (keyword === "mirrtext") {
    if (tokens.length !== 1 || tokens[0].quoted || !["0", "1"].includes(tokens[0].value)) throw new Error("Use mirrtext 0 or mirrtext 1.");
    setMirrorText(tokens[0].value === "1");
    return;
  }
  if (keyword === "mirror" && tokens.length) {
    if (tokens.length < 2 || tokens.length > 3 || tokens.some(token => token.quoted)) {
      throw new Error("Use mirror P1 P2 [keep|erase].");
    }
    const mode = tokens[2]?.value.toLowerCase() ?? "keep";
    if (mode !== "keep" && mode !== "erase") throw new Error("Choose keep or erase for the Mirror source.");
    const [first, second] = resolvePoints(tokens.slice(0, 2).map(token => token.value));
    mirrorSelection(first, second, mode === "erase");
    return;
  }
  if (keyword === "revolve" && tokens.length) {
    const usage = "Use revolve [ID] P1 P2 [DEGREES].";
    if (tokens.some(token => token.quoted)) throw new Error(usage);
    const values = tokens.map(token => token.value);
    const sourceId = isPointToken(values[0]) ? undefined : values.shift();
    if (values.length < 2 || values.length > 3) throw new Error(usage);
    const [first, second] = resolvePoints(values.slice(0, 2));
    revolveProfile(sourceId, first, second, values[2] === undefined ? 360 : scalar(values[2]));
    return;
  }
  if (isBreakTool(keyword) && tokens.length) {
    if (tokens.length !== (keyword === "break" ? 3 : 2) || tokens.slice(1).some(token => token.quoted)) {
      throw new Error("Use break targetId P1 P2 or breakatpoint targetId P.");
    }
    const [first, second] = resolvePoints(tokens.slice(1).map(token => token.value));
    applyBreak(tokens[0].value, first, second);
    return;
  }
  if (keyword === "join" && tokens.length) {
    const [source, ...candidates] = tokens;
    if (!source.quoted && !candidates.length && source.value.toLowerCase() === "multiple") {
      joinMultipleSelection();
      return;
    }
    if (!candidates.length) throw new Error("Use join sourceId candidateId …, join sourceId close, or join multiple.");
    const close = candidates.length === 1 && !candidates[0].quoted && candidates[0].value.toLowerCase() === "close";
    applyJoin(source.value, close ? [] : candidates.map(candidate => candidate.value), close);
    return;
  }
  if (keyword === "offset" && tokens.length) {
    offsetCommand(tokens);
    return;
  }
  if (isEdgeTool(keyword) && tokens.length) {
    if (tokens.length < 3 || tokens[1].quoted) {
      throw new Error(keyword === "trim" ? "Use trim targetId P boundaryId …" : "Use extend targetId start|end boundaryId …");
    }
    const targetId = tokens[0].value;
    const boundaryIds = tokens.slice(2).map(token => token.value);
    if (keyword === "trim") trimTarget(targetId, boundaryIds, resolvePoint(tokens[1].value));
    else {
      const endpoint = tokens[1].value.toLowerCase();
      if (endpoint !== "start" && endpoint !== "end") throw new Error("Choose the start or end endpoint to extend.");
      extendTarget(targetId, boundaryIds, endpoint);
    }
    return;
  }
  const reference = keyword === tool ? polylineDraft?.path.inputReference ?? points.at(-1) : undefined;
  if (keyword === "text" && tokens.length) {
    if (tokens.length !== 4 || tokens.slice(0, 3).some(token => token.quoted) || !tokens[3].quoted) {
      throw new Error('Use text X,Y height degrees "content".');
    }
    createText(resolvePoint(tokens[0].value, reference), scalar(tokens[1].value), scalar(tokens[2].value), tokens[3].value);
    return;
  }
  if (keyword === "textedit") {
    if (tokens.length !== 1 || !tokens[0].quoted) throw new Error('Use textedit "content".');
    editText(tokens[0].value);
    return;
  }
  if (tokens.some(token => token.quoted)) throw new Error("Quoted arguments are supported for text content.");
  const args = tokens.map(token => token.value);
  if (args.length && noArgumentCommands.has(keyword)) throw new Error(`“${keyword}” takes no arguments.`);
  if (keyword === "undo" || keyword === "redo") { undoOrRedo(keyword); return; }
  if (keyword === "u") { coordinate(keyword); return; }
  if (keyword === "delete") { deleteSelection(); return; }
  if (keyword === "explode") { explodeSelection(); return; }
  if (keyword === "fit") { fit(); return; }
  if (keyword === "finish" || keyword === "close" || keyword === "close-arc") {
    if (keyword === "close-arc" && tool !== "polyline") throw new Error("Choose Polyline before closing with a tangent arc.");
    coordinate(keyword);
    return;
  }
  if (keyword === "help") {
    message(`${pointHelp} ${commandHelp} · ${splineCommandSyntax} · ${splineEditSyntax}`);
    return;
  }
  if (Object.hasOwn(toolDefinitions, keyword) && !args.length) { setTool(keyword as Tool); return; }
  if (keyword === "move" && args.length === 1) { editSelection({ type: "move", delta: parseDisplacement(args[0]) }); return; }
  if (keyword === "copy" && args.length === 1) { editSelection({ type: "copy", delta: parseDisplacement(args[0]) }); return; }
  if (keyword === "rotate" && args.length === 2) {
    editSelection({ type: "rotate", base: resolvePoint(args[0], reference), angle: scalar(args[1]) });
    return;
  }
  if (keyword === "scale" && args.length === 2) {
    editSelection({ type: "scale", base: resolvePoint(args[0], reference), factor: scalar(args[1]) });
    return;
  }
  if ((keyword === "line" || keyword === "arc") && args[0]?.toLowerCase() === "continue") {
    continueFromCommand(keyword, args.slice(1));
    return;
  }
  if (keyword === "polyline" && args[0]?.toLowerCase() === "continue") {
    if (args.length !== 1) throw new Error("Use polyline continue to start, or polyline mixed continue followed by segments.");
    beginPolylineAtLatest();
    return;
  }
  if (keyword === "polyline" && args[0]?.toLowerCase() === "mixed") {
    appendShape(mixedPolylineFromCommand(args.slice(1), reference));
  } else if ((keyword === "line" || keyword === "polyline") && args.length >= 2) {
    const closed = args.at(-1)?.toLowerCase() === "close";
    const vertices = resolvePoints(closed ? args.slice(0, -1) : args, reference);
    if (keyword === "line") createLines(vertices, closed);
    else appendShape(straightPolyline(vertices, closed));
  } else if (keyword === "rectangle") {
    appendShape(rectangleFromCommand(args, reference));
  } else if (keyword === "dimension" && args.length === 5) {
    const [start, end, place] = resolvePoints(args.slice(1, 4), reference);
    appendShape(dimensionFromPoints(args[0].toLowerCase() as DimensionOrientation, start, end, place, scalar(args[4])));
  } else if (keyword === "arc") {
    finishArc(arcFromCommand(args, reference));
  } else if (keyword === "circle") {
    const mode = args[0].toLowerCase();
    if (mode === "ttt" && args.length === 7) {
      const ids = [args[1], args[3], args[5]];
      if (new Set(ids).size !== 3) throw new Error("Choose three different line or circle IDs.");
      const [pick1, pick2, pick3] = resolvePoints([args[2], args[4], args[6]]);
      const first = tangentOperand({ id: ids[0], pick: pick1 });
      const second = tangentOperand({ id: ids[1], pick: pick2 });
      const third = tangentOperand({ id: ids[2], pick: pick3 });
      appendShape(threeTangentCircle(first, second, third).circle);
    } else if (mode === "ttr" && args.length === 6) {
      const [id1, id2] = [args[1], args[3]];
      if (id1 === id2) throw new Error("Choose two different line or circle IDs.");
      const [pick1, pick2] = resolvePoints([args[2], args[4]]);
      appendShape(tangentCircle(tangentOperand({ id: id1, pick: pick1 }), tangentOperand({ id: id2, pick: pick2 }), scalar(args[5])).circle);
    } else if (mode === "diameter" && args.length === 3) {
      appendShape(circleFromDiameter(resolvePoint(args[1], reference), scalar(args[2])));
    } else if (mode === "2p" && args.length === 3) {
      const [first, second] = resolvePoints(args.slice(1), reference);
      appendShape(circleFromDiameterEndpoints(first, second));
    } else if (mode === "3p" && args.length === 4) {
      const [first, second, third] = resolvePoints(args.slice(1), reference);
      appendShape(circleThroughPoints(first, second, third));
    } else if (args.length === 2 && isPointToken(args[0])) {
      appendShape(circleFromRadius(resolvePoint(args[0], reference), scalar(args[1])));
    } else {
      throw new Error("Use circle C R, circle diameter C D, circle 2p P1 P2, circle 3p P1 P2 P3, circle ttr ID1 PICK1 ID2 PICK2 R or circle ttt ID1 PICK1 ID2 PICK2 ID3 PICK3.");
    }
  } else if (args.length === 0 && isPointToken(name) && !coordinateForm.hidden) {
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
  cancelOpen();
  history.replace(drawing);
  authoredContinuation.clear();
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

function download(bytes: BlobPart, type: string, extension: string, drawingName = fileName(extension)) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = drawingName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function addSample() {
  if (cancelOpen()) message("Open canceled.");
  if (!allowDiscard()) return;
  const example = new History(createDocument("Mounting plate", "mm"));
  const layer: Layer = { id: "detail", name: "Machining", color: "#87d9ad", visible: true, locked: false };
  const shapes: (Shape & { layerId: string })[] = [
    { ...rectangleShape({ x: 0, y: 0 }, { x: 160, y: 100 }), layerId: "0" },
    { ...rectangleShape({ x: 7, y: 7 }, { x: 153, y: 93 }), layerId: "0" },
    { ...straightPolyline([{ x: 45, y: 29 }, { x: 115, y: 29 }, { x: 126, y: 40 }, { x: 126, y: 60 }, { x: 115, y: 71 }, { x: 45, y: 71 }, { x: 34, y: 60 }, { x: 34, y: 40 }], true), layerId: layer.id },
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
  button.title = shortcut ? `${label} (${shortcut})` : label;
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

html("block-define").addEventListener("click", () => run(() => defineBlock(
  html<HTMLInputElement>("block-name").value, resolvePoint(blockPoint.value), html<HTMLInputElement>("block-keep").checked,
)));
html("block-redefine").addEventListener("click", () => run(() => redefineBlock(chosenBlock(), resolvePoint(blockPoint.value))));
html("block-insert").addEventListener("click", () => run(() => insertBlock(
  chosenBlock(), resolvePoint(blockPoint.value), scalar(blockRotation.value), scalar(blockScale.value),
)));

html("break-first").addEventListener("click", () => {
  if (!breakDraft?.first) return;
  breakDraft = { ...breakDraft, replaceFirst: true };
  renderPreview();
  message(instructions());
});
html("join-multiple").addEventListener("click", () => run(joinMultipleSelection));

for (const control of html("convert-polyline-settings").querySelectorAll("input, select")) {
  control.addEventListener("input", () => {
    if (conversionDraft) conversionDraft.prepared = undefined;
    renderPreview();
  });
}
html("convert-polyline-preview").addEventListener("click", () => run(previewPolylineConversion));
html("convert-polyline-apply").addEventListener("click", () => run(() => {
  const draft = conversionDraft;
  if (!draft || draft.serial !== history.changeSerial) throw new Error("Pick a source to convert.");
  applyPolylineConversion(draft.sourceId, conversionRequest(), draft.prepared);
}));
html("convert-polyline-cancel").addEventListener("click", () => setTool("select"));

splineEditMode.addEventListener("change", () => {
  const source = activeSplineEditSource();
  splineEditValue.value = splineEditMode.value === "weight" && source && splineEditDraft
    ? String(source.weights[splineEditDraft.index - 1]) : "";
  splineEditKnot.value = "";
  if (splineEditDraft) {
    if (source) {
      splineEditDraft.index = Math.max(1, Math.min(splineEditDraft.index, splineEditLimit(source)));
      splineEditIndex.value = String(splineEditDraft.index);
      if (splineEditMode.value === "weight") splineEditValue.value = String(source.weights[splineEditDraft.index - 1]);
    }
    splineEditDraft.position = undefined;
    splineEditDraft.preview = undefined;
  }
  updateSplineEditControls();
  renderPreview();
  message(splineEditInstructions());
});
splineEditIndex.addEventListener("change", () => run(() => changeSplineEditIndex(scalar(splineEditIndex.value))));
for (const input of [splineEditValue, splineEditKnot]) input.addEventListener("input", () => {
  if (splineEditDraft) splineEditDraft.preview = undefined;
  renderPreview();
});
html("spline-edit-previous").addEventListener("click", () => run(() => changeSplineEditIndex((splineEditDraft?.index ?? 1) - 1)));
html("spline-edit-next").addEventListener("click", () => run(() => changeSplineEditIndex((splineEditDraft?.index ?? 0) + 1)));
html("spline-edit-preview").addEventListener("click", () => run(() => previewSplineEdit()));
html("spline-edit-apply").addEventListener("click", () => run(() => {
  if (!splineEditDraft) throw new Error("Pick a spline to edit.");
  commitSplineEdit(splineEditDraft.sourceId, splineEditOperation());
}));
html("spline-edit-cancel").addEventListener("click", () => {
  if (splineEditDraft) {
    splineEditDraft.position = undefined;
    splineEditDraft.preview = undefined;
  }
  updateSplineEditControls();
  renderPreview();
  message(splineEditInstructions());
});

for (const control of splineControls) control.addEventListener("change", showSplineDraft);
html("spline-undo-point").addEventListener("click", () => run(undoSplinePoint));
html("spline-finish").addEventListener("click", () => run(finishSplineDraft));

offsetMode.addEventListener("change", () => {
  updateOffsetControls();
  message(offsetInstructions());
});
offsetUndo.addEventListener("click", () => run(undoOffsetStep));
html("offset-exit").addEventListener("click", finishOffset);

joinClose.addEventListener("change", () => message(instructions()));
function reselectDimensionSeries() {
  dimensionSeries = undefined;
  updateCoordinatePlaceholder();
  renderViewport();
  if (seriesMode()) message(instructions());
}

seriesEndpoint.addEventListener("change",reselectDimensionSeries);
seriesProperties.addEventListener("change",renderViewport);
seriesUndo.addEventListener("click",() => run(undoDimensionSeriesRow));
seriesReselect.addEventListener("click",reselectDimensionSeries);
html("dimension-series-finish").addEventListener("click",finishDimensionSeries);

continueLatest.addEventListener("click", () => {
  const active = tool;
  if (active === "polyline") run(beginPolylineAtLatest);
  else if (active === "line" || active === "arc") run(() => beginContinuation(active));
});
coordinateInput.addEventListener("input", () => {
  if (polylineDraft || (continuationDraft?.tool === "line" && continuationDraft.frame.kind === "arc")) renderPreview();
});

polylineMode.addEventListener("change", () => {
  polylineDraft?.path.clearIncomplete();
  coordinateInput.value = "";
  const activeFields = activePolylineFields().map(field => polylineFields[field]);
  for (const field of Object.values(polylineFields)) field.parentElement!.hidden = !activeFields.includes(field);
  const radiusWithAngle = polylineMode.value === "radius-angle";
  html("polyline-radius-label").textContent = radiusWithAngle ? "Positive arc radius" : "Signed arc radius";
  polylineRadius.title = radiusWithAngle ? "Positive radius in drawing units" : "Positive for minor, negative for major";
  polylineClockwise.parentElement!.hidden = !["radius", "center", "center-chord"].includes(polylineMode.value);
  updateCoordinatePlaceholder();
  renderPreview();
  message(instructions());
});
polylineStartWidth.addEventListener("input", renderPreview);
polylineEndWidth.addEventListener("input", renderPreview);
polylineAngle.addEventListener("input", renderPreview);
polylineRadius.addEventListener("input", renderPreview);
polylineChord.addEventListener("input", renderPreview);
polylineClockwise.addEventListener("change", renderPreview);
html("polyline-finish").addEventListener("click", () => run(() => finishPolyline("open")));
html("polyline-close-straight").addEventListener("click", () => run(() => finishPolyline("straight")));
html("polyline-close-tangent").addEventListener("click", () => run(() => finishPolyline("tangent")));
html("polyline-undo").addEventListener("click", undoPolylineSegment);

arcModeInput.addEventListener("change", () => {
  resetDraft();
  arcValue.value = arcMode() === "chord" ? "1" : arcMode() === "radius" ? "10" : "90";
  updateArcControls();
  updateCoordinatePlaceholder();
  renderViewport();
  message(instructions());
});
arcClockwise.addEventListener("change", () => {
  renderPreview();
  message(instructions());
});
arcValue.addEventListener("input", renderPreview);
function finishNumericArc() {
  finishArc(arcAtValue(numericDraftField(arcValue)));
}
arcCreate.addEventListener("click", () => run(finishNumericArc));
arcValue.addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  run(finishNumericArc);
});

rectangleMode.addEventListener("change", () => {
  resetDraft();
  updateRectangleControls();
  updateCoordinatePlaceholder();
  renderViewport();
  message(instructions());
});
for (const control of [rectangleCorner, rectangleKnownSide]) {
  control.addEventListener("change", () => {
    updateRectangleControls();
    renderPreview();
  });
}
for (const control of [rectangleRotation, rectangleLength, rectangleWidth, rectangleArea, rectangleRadius, rectangleChamferX, rectangleChamferY]) {
  control.addEventListener("input", renderPreview);
}

circleModeInput.addEventListener("change", () => {
  resetDraft();
  updateCoordinatePlaceholder();
  renderViewport();
  message(instructions());
});

tangentRadius.addEventListener("input", renderPreview);
tangentRadius.addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  run(() => finishCircle(solveTangentPicks(tangentRadius.value).circle));
});
tangentCreate.addEventListener("click", () => run(() => {
  if (circleMode() !== "ttt") {
    finishCircle(solveTangentPicks(tangentRadius.value).circle);
  } else if (tangentTriplePreview) {
    finishCircle(tangentTriplePreview.circle);
  }
}));

dimensionMode.addEventListener("change", () => {
  resetDraft();
  if (seriesMode()) seriesEndpoint.value = seriesMode() === "continued" ? "second" : "first";
  updateCoordinatePlaceholder();
  renderViewport();
  if (tool === "dimension") message(instructions());
});
arcLengthPartial.addEventListener("change", () => {
  if (curveDimensionDraft) curveDimensionDraft = {...curveDimensionDraft,arcPicks:undefined};
  renderViewport();
  if (tool === "dimension") message(instructions());
});

cornerScope.addEventListener("change", () => {
  cornerFirst = undefined;
  renderViewport();
  message(instructions());
});

canvas.addEventListener("pointerdown", event => {
  if (selectionDrag || panStart) return;
  if (event.button === 1 || (event.button === 0 && (tool === "pan" || spaceHeld))) {
    event.preventDefault();
    panStart = { pointer: event.pointerId, x: event.clientX, y: event.clientY, center };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add("panning");
    return;
  }
  if (event.button !== 0) return;
  canvas.focus({ preventScroll: true });
  const rect = canvas.getBoundingClientRect();
  const position = toModel(event.clientX - rect.x, event.clientY - rect.y);
  if (tool === "select") {
    beginSelectionDrag(event, position);
    return;
  }
  if (tool === "convertpolyline") {
    run(() => {
      stagePolylineConversion(entityAt(event));
      updateSelection();
      message(instructions());
    });
    return;
  }
  if (tool === "splinedit") {
    run(() => pickSplineEdit(event, position));
    return;
  }
  if (tangentMode()) {
    run(() => pickTangentOperand(entityAt(event), position));
    return;
  }
  if (isEdgeTool(tool)) {
    const operation = tool;
    run(() => editEdgeFromPointer(operation, event, position));
    return;
  }
  if (isCornerTool(tool)) {
    const operation = tool;
    run(() => pickCorner(operation, event, position));
    return;
  }
  if (isBreakTool(tool)) { run(() => pickBreak(event, position)); return; }
  if (tool === "join") {
    run(() => {
      const source = entityAt(event);
      if (!source) throw new Error("Pick a visible Join source.");
      if (!joinClose.checked && ![...selected].some(id => id !== source)) throw new Error("Select objects to join before picking a source.");
      applyJoin(source, joinClose.checked ? [] : [...selected], joinClose.checked);
    });
    return;
  }
  if (tool === "offset") {
    run(() => {
      if (startOffsetDraft().position.sourceId) offsetAtPoint(position);
      else chooseOffsetSource(entityAt(event));
    });
    return;
  }
  const mode = seriesMode();
  if (mode && !dimensionSeries?.active) {
    run(() => {
      const sourceId = entityAt(event);
      if (!sourceId) throw new Error("Pick a visible linear dimension.");
      dimensionSeries = new LinearDimensionSeries(history,mode,sourceId,chooseSeriesEndpoint(seriesEndpoint.value));
      updateCoordinatePlaceholder();
      renderViewport();
      message(instructions());
    });
    return;
  }
  if (tool === "dimension" && dimensionMode.value === "angular-circle" && !angularPickDraft) {
    run(() => {
      const item = activeAngularCircle(entityAt(event));
      angularPickDraft = {kind:"circle",revision:history.revision,id:item.id,source:angularCirclePick(item,position)};
      renderViewport();
      message(instructions());
    });
    return;
  }
  if (tool === "dimension" && dimensionMode.value === "angular-lines" &&
      (angularPickDraft?.kind !== "lines" || !angularPickDraft.pair)) {
    run(() => {
      const pick = pickedAngularLine(visibleModelEntity(entityAt(event)),position);
      const draft = angularPickDraft;
      angularPickDraft = draft?.kind === "lines" ? {...draft,pair:angularLinePair(draft.first,pick)}
        : {kind:"lines",revision:history.revision,first:pick};
      renderViewport();
      message(instructions());
    });
    return;
  }
  if (tool === "dimension" && curveDimensionDraft && needsArcLengthPoint()) {
    run(() => {
      const draft = curveDimensionDraft;
      const id = entityAt(event);
      if (!draft || id !== draft.id) throw new Error("Pick a point on the chosen source arc.");
      if (draft.index !== undefined && curvedDimensionPick(id,position,false).index !== draft.index) {
        throw new Error("Pick a point on the chosen curved polyline segment.");
      }
      stageArcLengthPick(position,false);
    });
    return;
  }
  if (tool === "dimension" && (radialMode() || dimensionMode.value === "angular-arc" || dimensionMode.value === "arc-length" || dimensionMode.value === "jogged-radius") && !curveDimensionDraft) {
    run(() => {
      curveDimensionDraft = {...curvedDimensionPick(entityAt(event),position,Boolean(radialMode()) || dimensionMode.value === "jogged-radius"),revision:history.revision};
      renderViewport();
      message(instructions());
    });
    return;
  }
  run(() => pointInput(snapped(position)));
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
  moveSelectionDrag(event, raw);
  if (!panStart && tool !== "select" && tool !== "pan" && tool !== "offset" && !isEdgeTool(tool) && !isCornerTool(tool)
      && !tangentMode()) {
    cursor = snapped(raw);
    cursorReadout(cursor);
    renderPreview();
  } else {
    snapMarker = undefined;
    cursorReadout(raw);
  }
});

function stopPan(event: PointerEvent) {
  if (panStart?.pointer !== event.pointerId) return;
  panStart = undefined;
  canvas.classList.remove("panning");
}
canvas.addEventListener("pointerup", event => run(() => finishSelectionDrag(event)));
function cancelGesture(event: PointerEvent) {
  stopPan(event);
  if (selectionDrag?.pointer === event.pointerId) cancelSelectionDrag();
}
canvas.addEventListener("lostpointercapture", cancelGesture);
canvas.addEventListener("pointercancel", cancelGesture);
function clearSnapPreview() {
  clearPointerPreview();
  renderPreview();
}
canvas.addEventListener("pointerleave", clearSnapPreview);
html("object-snap").addEventListener("change", clearSnapPreview);

function syncSnapModes() {
  for (const [mode, control] of snapModeInputs) control.checked = enabledSnapModes.has(mode);
  const count = enabledSnapModes.size;
  const picked = count === allSnapModes.length ? "All"
    : count === 1 ? snapModeLabels[[...enabledSnapModes][0]] : count > 1 ? `${count} enabled` : "None";
  html("snap-mode-summary").textContent = `Snap modes · ${picked}`;
  clearSnapPreview();
}

for (const mode of allSnapModes) {
  const label = document.createElement("label");
  const control = document.createElement("input");
  control.type = "checkbox";
  control.dataset.testid = `snap-mode-${mode}`;
  label.append(control, document.createTextNode(snapModeLabels[mode]));
  html("snap-mode-options").append(label);
  snapModeInputs.set(mode, control);
  control.addEventListener("change", () => {
    if (control.checked) enabledSnapModes.add(mode);
    else enabledSnapModes.delete(mode);
    syncSnapModes();
  });
}
html("snap-modes-all").addEventListener("click", () => {
  for (const mode of allSnapModes) enabledSnapModes.add(mode);
  syncSnapModes();
});
html("snap-modes-none").addEventListener("click", () => {
  enabledSnapModes.clear();
  syncSnapModes();
});
syncSnapModes();
canvas.addEventListener("contextmenu", event => {
  if (tool !== "polyline" || !polylineDraft?.path.hasSegment) return;
  event.preventDefault();
  run(() => finishPolyline("open"));
});

const resize = new ResizeObserver(([entry]) => {
  if (width === entry.contentRect.width && height === entry.contentRect.height) return;
  cancelSelectionDrag();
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
    if (polylineDraft) renderPreview();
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
    const name = layerName.value.trim();
    execute(() => {
      const layer = { id: id("layer"), name, color: "#e6b98f", visible: true, locked: false };
      return [{ type: "put-layer", layer }, { type: "activate-layer", id: layer.id }];
    });
    layerName.value = "";
    layerForm.hidden = true;
    html("add-layer").focus();
    message(`Layer "${name}" created.`);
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
  if (cancelOpen()) message("Open canceled.");
  if (!allowDiscard()) return;
  replace(createDocument(), true);
  message("New drawing.");
});
function cancelOpen(): boolean {
  const previous = openJob;
  openJob = undefined;
  openCancel.hidden = true;
  previous?.abort();
  return previous !== undefined;
}

function readOpenFile(file: File, signal: AbortSignal): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const reader = new FileReader();
    const abortRead = () => reader.abort();
    signal.addEventListener("abort", abortRead, { once: true });
    reader.addEventListener("loadend", () => signal.removeEventListener("abort", abortRead), { once: true });
    reader.addEventListener("load", () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error("Open could not read the file."));
    }, { once: true });
    reader.addEventListener("error", () => reject(reader.error ?? new Error("Open could not read the file.")), { once: true });
    reader.addEventListener("abort", () => reject(signal.reason), { once: true });
    reader.readAsArrayBuffer(file);
  });
}

function confirmOpenRevision(revision: number) {
  return history.revision === revision
    ? allowDiscard()
    : window.confirm("This drawing changed while the file was opening. Replace the current drawing?");
}

function renderDwgReportRows() {
  const report = displayedDwgReport;
  if (!report) return;
  const pageSize = 15;
  const start = dwgReportPage * pageSize;
  const filter = reportFilter.value;
  const shown = filter === "all" ? report.rows : report.rows.filter(row =>
    filter === "changed" ? row.outcome === "imported" && row.reasons.length > 0 : row.outcome === filter);
  const end = Math.min(start + pageSize,shown.length);
  html("dwg-report-page").textContent = shown.length ? `Objects ${start+1}–${end} of ${shown.length}` : "No matching source objects.";
  const rows = shown.slice(start,end).map(row => {
    const item = document.createElement("li");
    item.textContent = `${row.handle ?? `Index ${row.index}`} · ${row.type} · ${row.scope} · ${row.outcome}${row.reasons.length ? ` · ${row.reasons.join(" ")}` : ""}`;
    return item;
  });
  html("dwg-report-rows").replaceChildren(...rows);
  html<HTMLButtonElement>("dwg-report-previous").disabled = start === 0;
  html<HTMLButtonElement>("dwg-report-next").disabled = end === shown.length;
}

function showDwgReport(report: DwgImportReport, review: boolean) {
  displayedDwgReport = report;
  dwgReportPage = 0;
  reportFilter.value = "all";
  renderDwgReportRows();
  const counts = dwgReportSummary(report);
  html("dwg-report-title").textContent = review ? "Review DWG import" : "DWG import report";
  html("dwg-report-summary").textContent = `${report.sourceName} · ${report.dwgVersion} · Decoder status ${report.readStatus} · ${report.objectCount} examined objects. ${counts.imported} retained, ${counts.omitted} omitted, ${counts.unresolved} unresolved, ${counts.presentation} retained with presentation changes.`;
  const notes = html("dwg-report-notes");
  notes.replaceChildren();
  for (const text of [`This report records the initial import. The compiled decoder has a ${dwgWasmCeilingMiB} MiB linear-memory ceiling.`, ...report.settings]) {
    const note = document.createElement("li");
    note.textContent = text;
    notes.append(note);
  }
  reportConfirm.hidden = !review;
  reportClose.textContent = review ? "Cancel import" : "Close";
  reportDialog.returnValue = "";
  reportDialog.showModal();
}

function reviewDwg(report: DwgImportReport, signal: AbortSignal): Promise<boolean> {
  return new Promise(resolve => {
    const abort = () => reportDialog.close();
    reportDialog.addEventListener("close", () => {
      signal.removeEventListener("abort",abort);
      resolve(!signal.aborted && reportDialog.returnValue === "accept");
    },{once:true});
    signal.addEventListener("abort",abort,{once:true});
    showDwgReport(report,true);
  });
}

reportFilter.addEventListener("change", () => { dwgReportPage = 0; renderDwgReportRows(); });
html("dwg-report-previous").addEventListener("click", () => { dwgReportPage--; renderDwgReportRows(); });
html("dwg-report-next").addEventListener("click", () => { dwgReportPage++; renderDwgReportRows(); });
reportOpen.addEventListener("click", () => {
  const report = history.document.dwgImport;
  if (report) showDwgReport(report,false);
});
html("dwg-report-download").addEventListener("click", () => {
  if (displayedDwgReport) {
    const safe = displayedDwgReport.sourceName.replace(/[<>:"/\\|?*\u0000-\u001f]/g,"_");
    download(JSON.stringify(displayedDwgReport,null,2) + "\n","application/json",".json",`${safe}.import-report.json`);
  }
});
reportDialog.addEventListener("close", () => { displayedDwgReport = undefined; });

async function openFile(file: File) {
  cancelOpen();
  const job = new AbortController();
  openJob = job;
  const revision = history.revision;
  openCancel.hidden = false;
  message(`Opening "${file.name}"…`);
  try {
    if (file.size > drawingFileLimit) throw new Error("Open supports files up to 32 MiB.");
    const dxf = /\.dxf$/i.test(file.name);
    const bytes = await readOpenFile(file, job.signal);
    if (openJob !== job) return;
    if (/\.dwg$/i.test(file.name)) {
      message(`Decoding "${file.name}"…`);
      const candidate = await readDwgFile(file.name,bytes,job.signal);
      if (openJob !== job) return;
      const drawing = validateDocument(candidate);
      if (!drawing.dwgImport) throw new Error("DWG decoder did not return an import report.");
      const accepted = await reviewDwg(drawing.dwgImport,job.signal);
      if (openJob !== job) return;
      if (!accepted || !confirmOpenRevision(revision)) { message("Open canceled."); return; }
      replace(drawing,false);
      message(`Imported "${file.name}" as an editable CAD Studio drawing.`);
      return;
    }
    let source: string;
    try { source = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch {
      throw new Error(dxf
        ? "Open supports ASCII and UTF-8 DXF. Re-export legacy drawings as UTF-8 DXF (2007 or later)."
        : "Native drawings must use UTF-8 encoding.");
    }
    const { document: drawing, warnings } = dxf
      ? readDxf(source, file.name.replace(/\.dxf$/i, ""))
      : { document: parseDocument(source), warnings: [] };
    if (!confirmOpenRevision(revision)) { message("Open canceled."); return; }
    replace(drawing, !dxf);
    message(dxf
      ? `DXF import · ${dxfImportCoverage}${warnings.length ? ` ${warnings.join(" ")}` : ""}`
      : `Opened "${drawing.name}".`);
  } catch (error) {
    if (openJob === job) message(error instanceof Error ? error.message : String(error), true);
  } finally {
    if (openJob === job) cancelOpen();
  }
}

html("open-native").addEventListener("click", () => fileInput.click());
openCancel.addEventListener("click", () => {
  if (cancelOpen()) message("Open canceled.");
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (file) void openFile(file);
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
html("explode").addEventListener("click", () => run(explodeSelection));
html("delete").addEventListener("click", () => run(deleteSelection));
html("undo").addEventListener("click", () => run(() => undoOrRedo("undo")));
html("redo").addEventListener("click", () => undoOrRedo("redo"));
html("zoom-in").addEventListener("click", () => zoom(1.35));
html("zoom-out").addEventListener("click", () => zoom(1 / 1.35));
html("fit").addEventListener("click", () => run(fit));
html("export").addEventListener("click", () => exportDialog.showModal());
html("cancel-text").addEventListener("click", () => textDialog.close());
textDialog.addEventListener("close", () => { textAnchor = undefined; });
html("text-form").addEventListener("submit", event => {
  event.preventDefault();
  try {
    createText(resolvePoint(textPosition.value, textAnchor), scalar(textHeight.value), scalar(textRotation.value), textContent.value);
    textDialog.close();
  } catch (error) {
    html("text-error").textContent = error instanceof Error ? error.message : String(error);
  }
});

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
        message(`${format.toUpperCase()} download started at 1:${scale}. Print at actual size.${omittedSolidsNote(drawing, format.toUpperCase())}`);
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
  // A modal dialog owns the keyboard: drawing shortcuts must not edit the drawing behind it.
  if (exportDialog.open || textDialog.open || html<HTMLDialogElement>("solid-dialog").open) return;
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
    run(() => undoOrRedo(event.shiftKey ? "redo" : "undo"));
  } else if ((event.metaKey || event.ctrlKey) && key === "y") {
    event.preventDefault();
    undoOrRedo("redo");
  } else if (key === "delete" || key === "backspace") {
    event.preventDefault();
    run(deleteSelection);
  } else if (key === "enter" && (tool === "line" || tool === "arc") && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    if (continuationDraft && !points.length) message(continuationInstructions(continuationDraft));
    else if (!points.length) {
      const active = tool;
      run(() => beginContinuation(active));
    } else if (tool === "line") finishLine(false);
  } else if (key === "enter" && tool === "splinedit" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    run(() => coordinate(""));
  } else if (key === "enter" && tool === "spline" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    run(finishSplineDraft);
  } else if (key === "enter" && tool === "polyline" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    run(() => coordinate(""));
  } else if (key === "enter" && tool === "offset" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    finishOffset();
  } else if (key === "enter" && seriesMode() && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    finishDimensionSeries();
  } else if (event.code === "Space" && !(event.target instanceof HTMLButtonElement)) {
    event.preventDefault();
    spaceHeld = true;
  } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
    if (key === "u" && tool === "spline") {
      event.preventDefault();
      run(undoSplinePoint);
      return;
    }
    if (key === "u" && tool === "polyline") {
      event.preventDefault();
      undoPolylineSegment();
      return;
    }
    if (key === "u" && tool === "line") {
      event.preventDefault();
      run(undoLineSegment);
      return;
    }
    if (key === "u" && tool === "offset") {
      event.preventDefault();
      run(undoOffsetStep);
      return;
    }
    if (key === "u" && seriesMode()) {
      event.preventDefault();
      run(undoDimensionSeriesRow);
      return;
    }
    const match = (Object.keys(toolDefinitions) as Tool[]).find(item => toolDefinitions[item][1].toLowerCase() === key);
    if (match) setTool(match);
  }
});
window.addEventListener("keyup", event => { if (event.code === "Space") spaceHeld = false; });
window.addEventListener("blur", () => {
  spaceHeld = false;
  cancelSelectionDrag();
});
window.addEventListener("beforeunload", event => {
  if (history.document === savedDocument) return;
  event.preventDefault();
});

setTool("select");
render();
