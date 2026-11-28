import { defaultRadialExtension, radialArcExtensions, radialSourceFrame, type RadialArcExtension, type RadialExtensionStyle, type RadialSource } from "./radial-source.ts";
import { exactDelta, latticeLength, radialSide, roundoff } from "./analytic.ts";
import { diameterSign, diameterSymbolCost, layoutDiameterLabel } from "./diameter-label.ts";
import { LayoutCache } from "./layout-cache.ts";
import { angleComponents, readableAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import { CAD_TEXT_FONT, glyphPathCost, layoutText, type TextStyle } from "./typography.ts";

type LabelFacts = Readonly<{ placement: Point; textHeight: number; fontId: typeof CAD_TEXT_FONT }>;

export type LinearDimensionStyle = LabelFacts & Readonly<{ start: Point; end: Point }> & (
  | Readonly<{ mode: "aligned" }>
  | Readonly<{ mode: "linear"; angle: number }>
);
export type RadialMode = "radius" | "diameter";
export type RadialDimensionStyle = LabelFacts & Readonly<{ mode: RadialMode; source: RadialSource; extension: RadialExtensionStyle }>;
export type DimensionStyle = LinearDimensionStyle | RadialDimensionStyle;
export function isRadialDimension(style: DimensionStyle): style is RadialDimensionStyle {
  return style.mode === "radius" || style.mode === "diameter";
}

export type DimensionOrientation = "aligned" | "horizontal" | "vertical";
type Segment = readonly [Point, Point];
type Triangle = readonly [Point, Point, Point];
type DimensionLayout = Readonly<{
  measurement: number;
  radialCenter?: Point;
  line: Segment;
  extensions: readonly Segment[];
  arcExtensions: readonly RadialArcExtension[];
  arrows: readonly Triangle[];
  label: TextStyle & ReturnType<typeof layoutText>;
}>;

const cache = new LayoutCache<DimensionStyle, DimensionLayout>(2 * 1024 * 1024);
const dimensionDigits = 10;
const dimensionLabelSymbols = "0123456789.e+-R";

export function dimensionLabelGlyphBudget(): number {
  const worstSymbol = Math.max(...Array.from(dimensionLabelSymbols, text => glyphPathCost(layoutText({
    position: { x: 0, y: 0 }, text, height: 1, rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT,
  }).paths)));
  // Positive finite Number.toString() uses at most 21 fixed-format digits;
  // exponent notation needs the significant digits, point, e, sign and exponent.
  return worstSymbol * Math.max(21, dimensionDigits + 6) + Math.max(worstSymbol, diameterSymbolCost());
}
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const offset = (p: Point, axis: Point, length: number): Point => ({ x: p.x + axis.x * length, y: p.y + axis.y * length });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

export function dimensionFromPoints(
  orientation: DimensionOrientation, start: Point, end: Point, placement: Point, textHeight: number,
): LinearDimensionStyle & { kind: "dimension" } {
  const facts = { kind: "dimension", start, end, placement, textHeight, fontId: CAD_TEXT_FONT } as const;
  if (orientation === "aligned") return { ...facts, mode: "aligned" };
  if (orientation === "horizontal" || orientation === "vertical") {
    return { ...facts, mode: "linear", angle: orientation === "horizontal" ? 0 : 90 };
  }
  throw new Error("Dimension orientation must be aligned, horizontal or vertical.");
}

export function radialDimensionFromSource(
  mode: RadialMode, source: RadialSource, placement: Point, textHeight: number,
  extension: RadialExtensionStyle = defaultRadialExtension,
): RadialDimensionStyle & { kind: "dimension" } {
  const snapshot = source.kind === "polyline-arc"
    ? {...source,start:{...source.start},end:{...source.end}} : {...source,center:{...source.center}};
  const dimension = {kind:"dimension",mode,source:snapshot,extension:{...extension},placement:{...placement},textHeight,fontId:CAD_TEXT_FONT} as const;
  dimensionLayout(dimension);
  return dimension;
}

const numberLabel = (measurement: number) => {
  const significant = measurement.toPrecision(dimensionDigits);
  const rounded = Number(significant);
  return Number.isFinite(rounded) ? String(rounded) : significant;
};
const precisionMessage = "Dimension exceeds available coordinate precision. Move it nearer the origin or adjust its geometry.";
function checkedOffset(point: Point, axis: Point, length: number): Point {
  if (!Number.isFinite(length)) throw new Error(precisionMessage);
  if (length === 0) return point;
  const result = offset(point,axis,length);
  const actual = subtract(result,point);
  if (!Number.isFinite(result.x) || !Number.isFinite(result.y) ||
      Math.hypot(actual.x/length-axis.x,actual.y/length-axis.y) > Math.sqrt(Number.EPSILON)) {
    throw new Error(precisionMessage);
  }
  return result;
}

function placedLabel(style: TextStyle, diameterNumeric?: string): DimensionLayout["label"] {
  const localStyle = {...style,position:{x:0,y:0}};
  const local = diameterNumeric === undefined ? layoutText(localStyle,"center") :
    layoutDiameterLabel(localStyle,diameterNumeric,checkedOffset);
  const tolerance = style.height*Math.sqrt(Number.EPSILON);
  const translate = (x: number, y: number): Point => {
    const point = {x:style.position.x+x,y:style.position.y+y};
    const actual = subtract(point,style.position);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) ||
        Math.hypot(actual.x-x,actual.y-y) > tolerance) throw new Error(precisionMessage);
    return point;
  };
  const paths = local.paths.map(path => {
    const {x:minX,y:minY} = translate(path.bbox.minX,path.bbox.minY);
    const {x:maxX,y:maxY} = translate(path.bbox.maxX,path.bbox.maxY);
    return {bbox:{minX,minY,maxX,maxY,width:maxX-minX,height:maxY-minY},commands:path.commands.map(({command,args}) => {
      const mapped: number[] = [];
      for (let i=0;i<args.length;i+=2) {
        const point = translate(args[i],args[i+1]);
        mapped.push(point.x,point.y);
      }
      return {command,args:mapped};
    })};
  });
  return {...style,paths,min:translate(local.min.x,local.min.y),max:translate(local.max.x,local.max.y),advance:local.advance};
}

function radialLayout(style: RadialDimensionStyle): DimensionLayout {
  const {placement,textHeight,fontId} = style;
  const frame = radialSourceFrame(style.source);
  const {center,radius} = frame;
  const arrow = subtract(placement,center);
  const length = Math.hypot(arrow.x,arrow.y);
  if (!Number.isFinite(length)) throw new Error(precisionMessage);
  if (!length) throw new Error("Radial dimension placement must differ from the center.");
  if (!(radius > 0) || !Number.isFinite(radius)) throw new Error("Dimension radius must be positive and finite.");
  const diameter = style.mode === "diameter";
  const measurement = diameter ? radius*2 : radius;
  if (!Number.isFinite(measurement)) throw new Error("Dimension measurement exceeds the numeric range.");
  const axis = {x:arrow.x/length,y:arrow.y/length};
  const normal = {x:-axis.y,y:axis.x};
  const near = checkedOffset(center,axis,radius);
  const far = diameter ? checkedOffset(center,axis,-radius) : center;
  const outside = radialSide(center,radius,placement) > 0;
  const arrowLength = Math.min(textHeight*0.55,radius/4);
  if (!arrowLength || !Number.isFinite(arrowLength) || !(arrowLength*0.3)) throw new Error(precisionMessage);
  const side = outside ? 1 : -1;
  const nearBase = checkedOffset(near,axis,side*arrowLength);
  const farBase = diameter ? checkedOffset(far,axis,-side*arrowLength) : far;
  const triangle = (tip: Point, base: Point): Triangle =>
    [tip,checkedOffset(base,normal,arrowLength*0.3),checkedOffset(base,normal,-arrowLength*0.3)];
  const line: Segment = [outside ? farBase : far, outside ? (length-radius < arrowLength ? nearBase : placement) : near];
  const arrows = [triangle(near,nearBase),...(diameter ? [triangle(far,farBase)] : [])];
  const approachAngle = Math.atan2(axis.y,axis.x)*180/Math.PI;
  // Bound the roundoff of deriving a direction from a world point near a span
  // endpoint. This depends on the placement coordinate lattice, not the radius.
  const lattice = Number.EPSILON * (Math.hypot(placement.x/length,placement.y/length)/2);
  const boundaryUncertainty = (4*Number.EPSILON+lattice)*(180/Math.PI);
  const arcExtensions = radialArcExtensions(frame, style.extension, [
    {point:near,direction:axis,boundaryUncertainty},
    ...(diameter ? [{point:far,direction:{x:-axis.x,y:-axis.y},boundaryUncertainty}] : []),
  ]);
  const rotation = readableAngle(approachAngle);
  const writing = angleComponents(rotation);
  const position = checkedOffset(placement,{x:-writing.y,y:writing.x},textHeight*0.35);
  const numeric = numberLabel(measurement);
  const labelStyle = {position,text:diameter ? diameterSign+numeric : "R"+numeric,height:textHeight,rotation,handedness:1 as const,fontId};
  return {measurement,radialCenter:center,line,extensions:[],arcExtensions,arrows,label:placedLabel(labelStyle,diameter ? numeric : undefined)};
}

export function dimensionLayout(style: DimensionStyle): DimensionLayout {
  const cached = cache.get(style);
  if (cached) return cached;
  if (!Number.isFinite(style.textHeight) || style.textHeight <= 0) throw new Error("Dimension text height must be positive.");
  const radial = isRadialDimension(style);
  const result = radial ? radialLayout(style) : linearLayout(style);
  const anchors = !radial ? [style.start,style.end,style.placement] : [
    style.source,style.extension,style.placement,
    ...(style.source.kind === "polyline-arc" ? [style.source.start,style.source.end] : [style.source.center]),
  ];
  if (Object.isFrozen(style) && anchors.every(Object.isFrozen)) cache.set(style,result,4096+glyphPathCost(result.label.paths));
  return result;
}

function normalEstimate(origin: Point, placement: Point, normal: Point) {
  const arm = subtract(placement,origin);
  const x = arm.x*normal.x;
  const y = arm.y*normal.y;
  const distance = x+y;
  if (!Number.isFinite(distance)) throw new Error(precisionMessage);
  return {distance,uncertainty:roundoff*Math.abs(x)+roundoff*Math.abs(y)};
}

function linearNormalDistance(origin: Point, placement: Point, normal: Point, textHeight: number): number {
  const {distance,uncertainty} = normalEstimate(origin,placement,normal);
  if (Math.abs(distance) > uncertainty) return distance;
  // The stored direction is an angle, so its sine/cosine have representational
  // uncertainty. Fold cancellation to zero only below the local ink tolerance.
  if (uncertainty <= textHeight*Math.sqrt(Number.EPSILON)) return 0;
  throw new Error(precisionMessage);
}

function alignedNormalDistance(start: Point, end: Point, placement: Point, normal: Point): number {
  const {distance,uncertainty} = normalEstimate(start,placement,normal);
  if (Math.abs(distance)*Math.sqrt(Number.EPSILON) > uncertainty) return distance;
  // Resolve cancellation in the authored axis instead of treating a rounded
  // normalized dot product as a tiny extension or misclassifying an exact zero.
  const axis = exactDelta(end,start);
  const source = exactDelta(placement,start);
  const determinant = axis.x*source.y-axis.y*source.x;
  if (determinant === 0n) return 0;
  const magnitude = latticeLength(determinant**2n,axis.x**2n+axis.y**2n);
  return determinant < 0n ? -magnitude : magnitude;
}

function linearLayout(style: LinearDimensionStyle): DimensionLayout {
  const { start, end, placement, textHeight } = style;
  const delta = subtract(end, start);
  const length = Math.hypot(delta.x, delta.y);
  if (!Number.isFinite(length)) throw new Error("Dimension origin separation exceeds the numeric range.");
  if (length === 0) throw new Error("Dimension extension origins must differ.");
  const axis = style.mode === "aligned" ? { x: delta.x / length, y: delta.y / length } : angleComponents(style.angle);
  const normal = { x: -axis.y, y: axis.x };
  const signedMeasurement = style.mode === "aligned" ? length : dot(delta, axis);
  const measurement = Math.abs(signedMeasurement);
  if (!Number.isFinite(measurement) || measurement === 0) throw new Error("Dimension needs a nonzero projected distance.");

  const firstOffset = style.mode === "aligned" ? alignedNormalDistance(start,end,placement,normal) : linearNormalDistance(start,placement,normal,textHeight);
  const lastOffset = style.mode === "aligned" ? firstOffset : linearNormalDistance(end,placement,normal,textHeight);
  const first = checkedOffset(start, normal, firstOffset);
  const last = checkedOffset(first, axis, signedMeasurement);
  if (equal(first, last)) throw new Error("Dimension line is below available coordinate precision.");
  const line: Segment = [first, last];

  const extension = (origin: Point, onLine: Point, distance: number): Segment | undefined => {
    if (distance === 0) return;
    const sign = Math.sign(distance);
    const gap = Math.min(textHeight * 0.2, Math.abs(distance) / 2);
    return [checkedOffset(origin, normal, sign * gap), checkedOffset(onLine, normal, sign * textHeight * 0.25)];
  };
  const extensions = [extension(start, first, firstOffset), extension(end, last, lastOffset)]
    .filter((segment): segment is Segment => segment !== undefined);

  const arrowLength = Math.min(textHeight * 0.55, measurement / 4);
  const arrow = (tip: Point, towards: number): Triangle => {
    const base = checkedOffset(tip, axis, towards * arrowLength);
    return [tip, checkedOffset(base, normal, arrowLength * 0.3), checkedOffset(base, normal, -arrowLength * 0.3)];
  };
  const sign = Math.sign(signedMeasurement);
  const arrows = [arrow(first, sign), arrow(last, -sign)];
  if (![...line, ...extensions.flat(), ...arrows.flat()].every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    throw new Error("Dimension annotation exceeds the numeric range.");
  }
  const rotation = readableAngle(Math.atan2(axis.y, axis.x) * 180 / Math.PI);
  const writingDirection = angleComponents(rotation);
  const above = { x: -writingDirection.y, y: writingDirection.x };
  const labelStyle = {
    position: checkedOffset(checkedOffset(first, axis, signedMeasurement / 2), above, textHeight * 0.35),
    text: numberLabel(measurement), height: textHeight, rotation, handedness: 1 as const, fontId: style.fontId,
  };
  const label = placedLabel(labelStyle);
  return {measurement,line,extensions,arcExtensions:[],arrows,label};
}
