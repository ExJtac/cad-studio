import { affinePoint, affineTransformOffset, roundedPoint } from "./block-placement.ts";
import { curvedDimensionGeometry, defaultRadialExtension, radialArcExtensions, radialSourceFrame, radialSourceWitnesses, snapshotRadialSource, type CurvedDimensionSource, type RadialExtensionStyle, type RadialSource } from "./radial-source.ts";
import { checkRadialExtent, exactDelta, lattice, latticeLength, lineFrame, midpoint, orientation, radialSide, roundLatticeRatio, roundoff, supportingLineIntersection, type LineFrame } from "./analytic.ts";
import { arcCapGlyphCost, arcCapSign, layoutArcCapLabel, type ArcLengthSymbol } from "./arc-cap-label.ts";
import { diameterSign, diameterSymbolCost, layoutDiameterLabel } from "./diameter-label.ts";
import { projectedInkBounds } from "./ink-geometry.ts";
import { LayoutCache } from "./layout-cache.ts";
import { angleComponents, cardinalAngles, includesArcAngle, normalizeAngle, readableAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import type { Handedness } from "./orientation.ts";
import type { ArcOutline } from "./geometry.ts";
import { CAD_TEXT_FONT, glyphPathCost, layoutText, type TextStyle } from "./typography.ts";

type LabelFacts = Readonly<{ placement: Point; textHeight: number; fontId: typeof CAD_TEXT_FONT }>;

export type LinearDimensionStyle = LabelFacts & Readonly<{ start: Point; end: Point }> & (
  | Readonly<{ mode: "aligned" }>
  | Readonly<{ mode: "linear"; angle: number }>
);
export type RadialMode = "radius" | "diameter";
export type RadialDimensionStyle = LabelFacts & Readonly<{ mode: RadialMode; source: RadialSource; extension: RadialExtensionStyle }>;
type SourceSegment = Readonly<{start:Point;end:Point}>;
export type AngularCircleSource = Readonly<{kind:"circle-angle";center:Point;radius:number;firstAngle:number;second:Point}>;
export type AngularLinePair = Readonly<{kind:"line-pair";first:SourceSegment;second:SourceSegment}>;
export type AngularSource =
  | Readonly<{ kind: "points"; vertex: Point; first: Point; second: Point }>
  | AngularCircleSource | AngularLinePair
  | CurvedDimensionSource;
export type AngularDimensionStyle = LabelFacts & Readonly<{ mode: "angular"; source: AngularSource }>;
export type ArcLengthSpan = Readonly<{start:number;end:number}>;
export type ArcLengthDimensionStyle = LabelFacts & Readonly<{
  mode:"arc-length"; source:CurvedDimensionSource; span:ArcLengthSpan; symbol:ArcLengthSymbol;
}>;
export const fullArcLengthSpan: ArcLengthSpan = Object.freeze({start:0,end:1});
export type JoggedRadiusDimensionStyle = Readonly<{
  mode:"jogged-radius";source:RadialSource;aimAngle:number;aimDistance:number;localOverride:Point;localJog:Point;
  jogAngle:number;jogSide:Handedness;extension:RadialExtensionStyle;textHeight:number;fontId:typeof CAD_TEXT_FONT;
}>;
export const defaultJogAngle = 45;
export type OrdinateAxis = "x" | "y";
export type OrdinateDatum = Readonly<{origin:Point;rotation:number;handedness:Handedness}>;
export type OrdinateDimensionStyle = Readonly<{
  mode:"ordinate"; datum:OrdinateDatum; localFeature:Point; localLeader:Point;
  axis:OrdinateAxis; textHeight:number; fontId:typeof CAD_TEXT_FONT;
}>;
type SpanDimensionStyle = LinearDimensionStyle | RadialDimensionStyle | AngularDimensionStyle | ArcLengthDimensionStyle | JoggedRadiusDimensionStyle;
export type DimensionStyle = SpanDimensionStyle | OrdinateDimensionStyle;
export function isRadialDimension(style: DimensionStyle): style is RadialDimensionStyle {
  return style.mode === "radius" || style.mode === "diameter";
}

export type DimensionOrientation = "aligned" | "horizontal" | "vertical";
type Segment = readonly [Point, Point];
const segmentLine = ([start,end]: Segment) => ({kind:"segment",start,end} as const);
type Triangle = readonly [Point, Point, Point];
type LayoutFacts = Readonly<{
  measurement: number;
  label: TextStyle & ReturnType<typeof layoutText>;
}>;
type DimensionPath = Readonly<{
  kind:"path";points:readonly Point[];branches:readonly (readonly Point[])[];
}>;
type SpanDimensionLayout = LayoutFacts & Readonly<{
  kind: "span";
  measurementUnit: "drawing" | "degrees";
  center?: Point;
  linear?: Readonly<{axis:Point;sourceOffsets:Readonly<{first:number;second:number}>}>;
  sourceNodes?: readonly Point[];
  jog?: Readonly<{trueCenter:Point;overrideCenter:Point;rim:Point;midpoint:Point;placement:Point;jogPick:Point}>;
  dimensionLine: Readonly<{ kind: "segment"; start: Point; end: Point }> | ArcOutline | DimensionPath;
  extensions: readonly Segment[];
  arcExtensions: readonly ArcOutline[];
  arrows: readonly Triangle[];
}>;
type OrdinateLayout = LayoutFacts & Readonly<{
  kind:"ordinate";
  measurementUnit:"drawing";
  localFeature:Point;
  localLeader:Point;
  leader:readonly Point[];
  sourceNodes:readonly Point[];
}>;
type DimensionLayout = SpanDimensionLayout | OrdinateLayout;

const cache = new LayoutCache<DimensionStyle, DimensionLayout>(2 * 1024 * 1024);
const dimensionDigits = 10;
const dimensionLabelSymbols = "0123456789.e+-R°";

export function dimensionLabelGlyphBudget(): number {
  const worstSymbol = Math.max(...Array.from(dimensionLabelSymbols, text => glyphPathCost(layoutText({
    position: { x: 0, y: 0 }, text, height: 1, rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT,
  }).paths)));
  // Positive finite Number.toString() uses at most 21 fixed-format digits;
  // exponent notation needs the significant digits, point, e, sign and exponent.
  return worstSymbol * Math.max(21, dimensionDigits + 6) + Math.max(worstSymbol, diameterSymbolCost(), arcCapGlyphCost());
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
  const snapshot = snapshotRadialSource(source);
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
  return translatedLabel(style,local);
}

function translatedLabel(style: TextStyle, local: ReturnType<typeof layoutText>): LayoutFacts["label"] {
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

function radialBoundaryUncertainty(placement: Point, length: number): number {
  // Use the placement lattice, independently from the source radius, to
  // bound the inferred direction when near a source arc endpoint.
  const lattice = Number.EPSILON*(Math.hypot(placement.x/length,placement.y/length)/2);
  return (4*Number.EPSILON+lattice)*(180/Math.PI);
}

function radialAim(source: RadialSource, placement: Point) {
  const frame = radialSourceFrame(source);
  const {center,radius} = frame;
  const arm = subtract(placement,center);
  const length = Math.hypot(arm.x,arm.y);
  if (!Number.isFinite(length)) throw new Error(precisionMessage);
  if (!length) throw new Error("Radial dimension placement must differ from the center.");
  if (!(radius > 0) || !Number.isFinite(radius)) throw new Error("Dimension radius must be positive and finite.");
  const axis = {x:arm.x/length,y:arm.y/length};
  const rim = checkedOffset(center,axis,radius);
  const side = radialSide(center,radius,placement);
  const boundaryUncertainty = radialBoundaryUncertainty(placement,length);
  return {frame,center,radius,length,axis,rim,side,boundaryUncertainty};
}

function radialArrowLength(textHeight: number, radius: number): number {
  const length = Math.min(textHeight*0.55,radius/4);
  if (!Number.isFinite(length) || !(length*0.3 > 0)) throw new Error(precisionMessage);
  return length;
}

function arrowhead(tip: Point, base: Point, normal: Point, length: number): Triangle {
  return [tip,checkedOffset(base,normal,length*0.3),checkedOffset(base,normal,-length*0.3)];
}

function radialLayout(style: RadialDimensionStyle): SpanDimensionLayout {
  const {placement,textHeight,fontId} = style;
  const {frame,center,radius,length,axis,rim:near,side:placementSide,boundaryUncertainty} = radialAim(style.source,placement);
  const diameter = style.mode === "diameter";
  const measurement = diameter ? radius*2 : radius;
  if (!Number.isFinite(measurement)) throw new Error("Dimension measurement exceeds the numeric range.");
  const normal = leftNormal(axis);
  const far = diameter ? checkedOffset(center,axis,-radius) : center;
  const outside = placementSide > 0;
  const arrowLength = radialArrowLength(textHeight,radius);
  const side = outside ? 1 : -1;
  const nearBase = checkedOffset(near,axis,side*arrowLength);
  const farBase = diameter ? checkedOffset(far,axis,-side*arrowLength) : far;
  const line: Segment = [outside ? farBase : far, outside ? (length-radius < arrowLength ? nearBase : placement) : near];
  const arrows = [arrowhead(near,nearBase,normal,arrowLength),...(diameter ? [arrowhead(far,farBase,normal,arrowLength)] : [])];
  const approachAngle = rayAngle(axis);
  const arcExtensions = radialArcExtensions(frame, style.extension, [
    {point:near,direction:axis,boundaryUncertainty},
    ...(diameter ? [{point:far,direction:{x:-axis.x,y:-axis.y},boundaryUncertainty}] : []),
  ]);
  const rotation = readableAngle(approachAngle);
  const writing = angleComponents(rotation);
  const position = checkedOffset(placement,{x:-writing.y,y:writing.x},textHeight*0.35);
  const numeric = numberLabel(measurement);
  const labelStyle = {position,text:diameter ? diameterSign+numeric : "R"+numeric,height:textHeight,rotation,handedness:1 as const,fontId};
  return {kind:"span",measurement,measurementUnit:"drawing",center,dimensionLine:segmentLine(line),extensions:[],arcExtensions,arrows,label:placedLabel(labelStyle,diameter ? numeric : undefined)};
}

export function dimensionFramePoints(style: DimensionStyle): readonly Point[] {
  if (style.mode === "ordinate") return dimensionLayout(style).sourceNodes;
  if (style.mode === "arc-length") return arcLengthFrame(style.source,style.span).witnesses;
  if (style.mode === "jogged-radius") {
    const jog = dimensionLayout(style).jog!;
    return [...radialSourceWitnesses(style.source),jog.overrideCenter,jog.jogPick,jog.rim,jog.midpoint];
  }
  if (!("source" in style)) return [style.start,style.end];
  const source = style.source;
  if (source.kind === "points") return [source.vertex,source.first,source.second];
  if (source.kind === "circle-angle") return [source.center,angularCircleRim(source),source.second];
  if (source.kind === "line-pair") return [angularLineVertex(source),source.first.start,source.first.end,source.second.start,source.second.end];
  return radialSourceWitnesses(source);
}

export function angularDimensionFromSource(
  source: AngularSource, placement: Point, textHeight: number,
): AngularDimensionStyle & { kind: "dimension" } {
  const copySegment = ({start,end}: SourceSegment) => ({start:{...start},end:{...end}});
  let snapshot: AngularSource;
  switch (source.kind) {
    case "points": snapshot = {...source,vertex:{...source.vertex},first:{...source.first},second:{...source.second}}; break;
    case "polyline-arc": snapshot = {kind:source.kind,bulge:source.bulge,...copySegment(source)}; break;
    case "circle-angle": snapshot = {...source,center:{...source.center},second:{...source.second}}; break;
    case "line-pair": snapshot = {...source,first:copySegment(source.first),second:copySegment(source.second)}; break;
    case "arc": snapshot = {...source,center:{...source.center}}; break;
  }
  const dimension = {kind:"dimension",mode:"angular",source:snapshot,placement:{...placement},textHeight,fontId:CAD_TEXT_FONT} as const;
  dimensionLayout(dimension);
  return dimension;
}

type ExactRay = ReturnType<typeof exactDelta>;
const exactCross = (a: ExactRay,b: ExactRay) => a.x*b.y-a.y*b.x;
const exactDot = (a: ExactRay,b: ExactRay) => a.x*b.x+a.y*b.y;
const leftNormal = (axis: Point): Point => ({x:-axis.y,y:axis.x});

function exactTurn(a: ExactRay,b: ExactRay): number {
  const cross = exactCross(a,b);
  const dot = exactDot(a,b);
  // Shift both products equally before converting to Number. Keep subnormal
  // angular ratios where possible without overflowing large coordinate lattices.
  const bits = (cross < 0n ? -cross : cross).toString(2).length;
  const dotBits = (dot < 0n ? -dot : dot).toString(2).length;
  const shift = BigInt(Math.max(0,Math.max(bits,dotBits)-1000));
  const scaled = (value: bigint) => value < 0n ? -Number((-value)>>shift) : Number(value>>shift);
  return normalizeAngle(Math.atan2(scaled(cross),scaled(dot))*(180/Math.PI));
}

type AngularBoundary = Readonly<{origin: Point; ray: ExactRay; axis: Point; angle: number;
  projected?: true;
  support?: Readonly<{frame:LineFrame; parameter:bigint; denominator:bigint; axisSquared:bigint; sign:number}>}>;
type AngularFrame = Readonly<{
  vertex: Point;
  first: AngularBoundary;
  second: AngularBoundary;
  sourceNodes: readonly Point[];
  signedSweep?: number;
}>;

const zeroPoint = {x:0,y:0};
const rayAngle = (ray: Point) => normalizeAngle(Math.atan2(ray.y,ray.x)*(180/Math.PI));
function pointBoundary(vertex: Point, origin: Point): AngularBoundary {
  const arm = subtract(origin,vertex);
  const length = Math.hypot(arm.x,arm.y);
  if (length === 0) throw new Error("Angular dimension rays must differ from the vertex.");
  if (!Number.isFinite(length)) throw new Error(precisionMessage);
  const axis = {x:arm.x/length,y:arm.y/length};
  return {origin,ray:exactDelta(origin,vertex),axis,angle:rayAngle(arm)};
}
function angleBoundary(origin: Point, angle: number): AngularBoundary {
  const axis = angleComponents(angle);
  return {origin,ray:exactDelta(axis,zeroPoint),axis,angle,projected:true};
}

export function angularCircleRim(source: Omit<AngularCircleSource,"second">): Point {
  if (!(source.radius > 0) || !(source.firstAngle >= 0 && source.firstAngle < 360)) {
    throw new Error("Angular circle source needs a positive radius and a rim angle in [0°, 360°).");
  }
  checkRadialExtent(source.center,source.radius);
  return checkedOffset(source.center,angleComponents(source.firstAngle),source.radius);
}

export function angularCircleFirstAngle(circle: Readonly<{center:Point;radius:number}>, pick: Point): number {
  const firstAngle = rayAngle(pointBoundary(circle.center,pick).axis);
  angularCircleRim({...circle,kind:"circle-angle",firstAngle});
  return firstAngle;
}

function linePairFrame(source: AngularLinePair) {
  const first = lineFrame(source.first);
  const second = lineFrame(source.second);
  const a = exactDelta(first.end,first.origin);
  const b = exactDelta(second.end,second.origin);
  const determinant = exactCross(a,b);
  if (determinant === 0n) throw new Error("Parallel or coincident segments cannot define an angular dimension.");
  const crossing = supportingLineIntersection(first,second);
  if (crossing.kind !== "crossing") throw new Error("The angular dimension intersection cannot be resolved at this coordinate precision.");
  const shared = [first.origin,first.end].find(point => equal(point,second.origin) || equal(point,second.end));
  const displacement = exactDelta(second.origin,first.origin);
  const parameter = exactCross(displacement,b);
  const secondParameter = exactCross(displacement,a);
  const denominator = determinant < 0n ? -determinant : determinant;
  const root = exactDelta(first.origin,zeroPoint);
  // Reconstruct the world vertex from the authored dyadic lines. Independently
  // rounded station products can lose model units in far-endpoint cancellation.
  const coordinate = (origin: bigint,direction: bigint): number =>
    roundLatticeRatio(origin*determinant+direction*parameter,determinant);
  const vertex = shared ?? {x:coordinate(root.x,a.x),y:coordinate(root.y,a.y)};
  const tolerance = Math.min(first.length,second.length)*Math.sqrt(Number.EPSILON);
  const verifyStation = (frame: LineFrame, station: number): void => {
    if (shared) return;
    const arm = subtract(vertex,frame.origin);
    const residual = subtract(arm,{x:frame.axis.x*station,y:frame.axis.y*station});
    if (!(Math.hypot(residual.x,residual.y) <= tolerance) || (station !== 0 && equal(vertex,frame.origin))) {
      throw new Error("The angular dimension intersection cannot be resolved at this coordinate precision.");
    }
  };
  verifyStation(first,crossing.first);
  verifyStation(second,crossing.second);
  const sign = determinant < 0n ? -1n : 1n;
  return {vertex,first,second,a,b,denominator,firstParameter:sign*parameter,secondParameter:sign*secondParameter};
}

export function angularLineVertex(source: AngularLinePair): Point {
  return linePairFrame(source).vertex;
}

function circleAngularFrame(source: AngularCircleSource): AngularFrame {
  const {center:vertex,second} = source;
  const first = angularCircleRim(source);
  const boundary = pointBoundary(vertex,second);
  if (unresolvedCurveBoundary(vertex,first,second)) {
    throw new Error("Choose a second endpoint in a different direction from the first rim point.");
  }
  return {vertex,first:angleBoundary(first,source.firstAngle),second:boundary,sourceNodes:[vertex,first,second]};
}

export function angularCircleWithSecond(source: Omit<AngularCircleSource,"second">, second: Point): AngularCircleSource {
  const snapshot = {...source,second};
  circleAngularFrame(snapshot);
  return snapshot;
}

function angularFrame(source: AngularSource, placement: Point): AngularFrame {
  if (source.kind === "points") {
    const {vertex,first,second} = source;
    return {vertex,first:pointBoundary(vertex,first),second:pointBoundary(vertex,second),sourceNodes:[vertex,first,second]};
  }
  if (source.kind === "circle-angle") return circleAngularFrame(source);
  if (source.kind === "line-pair") {
    const {vertex,first,second,a,b,denominator,firstParameter,secondParameter} = linePairFrame(source);
    const firstSide = orientation(first.origin,first.end,placement);
    const secondSide = orientation(second.origin,second.end,placement);
    const pick = exactDelta(placement,vertex);
    const sign = (value: bigint) => value > 0n ? 1 : value < 0n ? -1 : 0;
    if (!firstSide || !secondSide || sign(exactCross(a,pick)) !== firstSide || sign(exactCross(b,pick)) !== secondSide) {
      throw new Error("Place the angular dimension inside a sector, away from its boundary lines.");
    }
    const side = sign(exactCross(a,b));
    const boundary = (frame: LineFrame, ray: ExactRay, parameter: bigint, sign: number): AngularBoundary => {
      const axis = {x:frame.axis.x*sign,y:frame.axis.y*sign};
      return {origin:frame.origin,ray:{x:ray.x*BigInt(sign),y:ray.y*BigInt(sign)},
        axis,angle:rayAngle(axis),support:{frame,parameter,denominator,axisSquared:exactDot(ray,ray),sign}};
    };
    return {vertex,first:boundary(first,a,firstParameter,-secondSide*side),second:boundary(second,b,secondParameter,firstSide*side),
      sourceNodes:[vertex,first.origin,first.end,second.origin,second.end]};
  }
  const {center:vertex,startAngle,signedSweep,pointAt} = curvedDimensionGeometry(source);
  const first = pointAt(0), second = pointAt(1);
  return {vertex,first:angleBoundary(first,startAngle),second:angleBoundary(second,normalizeAngle(startAngle+signedSweep)),
    signedSweep,sourceNodes:[vertex,first,second]};
}

function angularExtension(vertex: Point, boundary: AngularBoundary, tip: Point, radius: number): Segment | undefined {
  const {support,origin} = boundary;
  if (!support) {
    const arm = subtract(origin,vertex);
    const length = Math.hypot(arm.x,arm.y);
    if (!Number.isFinite(length)) throw new Error(precisionMessage);
    if (length === radius || equal(origin,tip)) return;
    return [origin,tip];
  }
  // Along the authored segment the virtual vertex is parameter/denominator.
  // Compare the signed dimension radius to each endpoint distance by squaring
  // both magnitudes in the coordinate lattice. No distant coordinate, length
  // or parent-radius epsilon can hide a representable outside interval.
  const {frame,parameter,denominator,axisSquared,sign} = support;
  const radialSquared = (lattice(radius)*denominator)**2n;
  const compare = (endpoint: Point, endpointParameter: bigint): number => {
    const distance = endpointParameter-parameter;
    const side = distance < 0n ? -1 : distance > 0n ? 1 : 0;
    if (sign !== side) return sign;
    // Contact is also exact in the model when both authored radial distances
    // round to the same annotation radius. This avoids a spurious one-ULP
    // stroke at an irrational radius, without treating adjacent radii as equal.
    if (Math.hypot(endpoint.x-vertex.x,endpoint.y-vertex.y) === radius) return 0;
    const difference = radialSquared-distance**2n*axisSquared;
    return difference < 0n ? -sign : difference > 0n ? sign : 0;
  };
  if (compare(frame.origin,0n) < 0 && !equal(frame.origin,tip)) return [frame.origin,tip];
  if (compare(frame.end,denominator) > 0 && !equal(frame.end,tip)) return [frame.end,tip];
}

function unresolvedCurveBoundary(vertex: Point, endpoint: Point, pick: Point): boolean {
  const ray = subtract(endpoint,vertex);
  const arm = subtract(pick,vertex);
  const rayLength = Math.hypot(ray.x,ray.y);
  const armLength = Math.hypot(arm.x,arm.y);
  const a = {x:ray.x/rayLength,y:ray.y/rayLength};
  const b = {x:arm.x/armLength,y:arm.y/armLength};
  // Curve endpoints and a placement computed along their supporting radius
  // can land on adjacent coordinate lattice points. Bound that rounding per
  // determinant term, so an unrelated large coordinate does not erase a sliver.
  const error = (value: number,origin: number,length: number) =>
    4*Number.EPSILON*(Math.abs(value)/length+Math.abs(origin)/length);
  const ax = error(endpoint.x,vertex.x,rayLength), ay = error(endpoint.y,vertex.y,rayLength);
  const bx = error(pick.x,vertex.x,armLength), by = error(pick.y,vertex.y,armLength);
  const uncertainty = ax*Math.abs(b.y)+ay*Math.abs(b.x)+bx*Math.abs(a.y)+by*Math.abs(a.x)+ax*by+ay*bx;
  return dot(a,b) > 0 && Math.abs(a.x*b.y-a.y*b.x) <= uncertainty;
}

function angularLayout(style: AngularDimensionStyle): SpanDimensionLayout {
  const {placement,textHeight,fontId} = style;
  const {vertex,first,second,sourceNodes,signedSweep} = angularFrame(style.source,placement);
  if (![...sourceNodes,placement].every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    throw new Error(precisionMessage);
  }
  const a = first.ray, b = second.ray;
  const pick = exactDelta(placement,vertex);
  if (!exactDot(pick,pick)) throw new Error("Angular dimension placement must differ from the vertex.");
  const determinant = exactCross(a,b);
  const side = signedSweep === undefined ? Number(determinant > 0n) - Number(determinant < 0n)
    : Math.sign(signedSweep)*(Math.abs(signedSweep) < 180 ? 1 : Math.abs(signedSweep) > 180 ? -1 : 0);
  if (side === 0 && exactDot(a,b) > 0n) throw new Error("Angular dimension rays must point in different directions.");
  const fromFirst = exactCross(a,pick);
  const beforeSecond = exactCross(pick,b);
  const unresolvedBoundary = [first,second].some(boundary =>
    boundary.projected && unresolvedCurveBoundary(vertex,boundary.origin,placement));
  if (unresolvedBoundary || (!fromFirst && exactDot(a,pick) > 0n) || (!beforeSecond && exactDot(b,pick) > 0n)) {
    throw new Error("Place the angular dimension inside a sector, away from its boundary rays.");
  }
  const firstSector = side < 0 ? fromFirst > 0n || beforeSecond > 0n : fromFirst > 0n && beforeSecond > 0n;
  const [startBoundary,endBoundary] = firstSector ? [first,second] : [second,first];
  const startAngle = startBoundary.angle;
  const firstSweep = signedSweep === undefined ? exactTurn(a,b) : signedSweep > 0 ? signedSweep : 360+signedSweep;
  const secondSweep = signedSweep === undefined ? exactTurn(b,a) : signedSweep < 0 ? -signedSweep : 360-signedSweep;
  const sweepAngle = firstSector ? firstSweep : secondSweep;
  const openSweep = firstSector ? secondSweep : firstSweep;
  const radius = Math.hypot(placement.x-vertex.x,placement.y-vertex.y);
  if (style.source.kind === "line-pair" && sweepAngle >= 180) throw new Error(precisionMessage);
  const idealChord = signedSweep === undefined ? subtract(endBoundary.axis,startBoundary.axis) : undefined;
  const annotation = dimensionArc(vertex,radius,startAngle,sweepAngle,textHeight,openSweep,idealChord);
  const {dimensionLine,arrows,middle,middleAxis,rotation} = annotation;
  const extensions = [
    angularExtension(vertex,startBoundary,dimensionLine.start,radius),
    angularExtension(vertex,endBoundary,dimensionLine.end,radius),
  ].filter((item): item is Segment => item !== undefined);
  const labelStyle = {position:zeroPoint,text:numberLabel(sweepAngle)+"°",height:textHeight,rotation,handedness:1 as const,fontId};
  const label = placedArcLabel(labelStyle,layoutText(labelStyle,"center"),middle,middleAxis,radius,false);
  return {kind:"span",measurement:sweepAngle,measurementUnit:"degrees",sourceNodes,dimensionLine,extensions,arcExtensions:[],arrows,label};
}

function placedArcLabel(
  style: TextStyle, ink: ReturnType<typeof layoutText>, middle: Point, radial: Point, radius: number, inside: boolean,
): LayoutFacts["label"] {
  const tangent = leftNormal(radial);
  const box = projectedInkBounds(ink.paths,point => ({x:dot(point,tangent),y:dot(point,radial)}));
  const gap = style.height*0.35;
  let offset = gap-box.minY;
  if (inside) {
    // The entire ink bounding rectangle must clear the inside of the arc.
    // Compute the sagitta at its widest tangent extent in a stable form.
    const width = Math.max(Math.abs(box.minX),Math.abs(box.maxX));
    const ratio = width/radius;
    if (ratio < 1) {
      const sagitta = width*ratio/(1+Math.sqrt((1-ratio)*(1+ratio)));
      const inset = -gap-sagitta-box.maxY;
      if (radius+inset+box.minY >= -(radius-sagitta)+gap) offset = inset;
    }
  }
  return translatedLabel({...style,position:checkedOffset(middle,radial,offset)},ink);
}

function arcChordIsRepresentable(
  start: Point, end: Point, radius: number, startAngle: number, sweepAngle: number,
  openSweep = 360-sweepAngle, idealChord?: Point,
): boolean {
  const length = 2*Math.sin(Math.min(sweepAngle,openSweep)*(Math.PI/360));
  if (!(length > 0) || equal(start,end)) return false;
  const tangent = leftNormal(angleComponents(startAngle+sweepAngle/2));
  const ideal = idealChord ?? {x:tangent.x*length,y:tangent.y*length};
  const actual = subtract(end,start);
  return Math.hypot(actual.x/radius-ideal.x,actual.y/radius-ideal.y) <= length*Math.sqrt(Number.EPSILON);
}

function dimensionArc(
  center: Point, radius: number, startAngle: number, sweepAngle: number, textHeight: number,
  openSweep = 360-sweepAngle, idealChord?: Point,
) {
  const endAngle = normalizeAngle(startAngle+sweepAngle);
  if (!(radius > 0 && sweepAngle > 0 && sweepAngle < 360) || endAngle === startAngle) {
    throw new Error(precisionMessage);
  }
  const startAxis = angleComponents(startAngle);
  const endAxis = angleComponents(endAngle);
  const start = checkedOffset(center,startAxis,radius);
  const end = checkedOffset(center,endAxis,radius);
  const middleAngle = normalizeAngle(startAngle+sweepAngle/2);
  const middleAxis = angleComponents(middleAngle);
  if (!arcChordIsRepresentable(start,end,radius,startAngle,sweepAngle,openSweep,idealChord)) throw new Error(precisionMessage);
  const dimensionLine: ArcOutline = {kind:"arc",center,radius,startAngle,sweepAngle,start,end};
  for (const angle of cardinalAngles) {
    if (includesArcAngle(dimensionLine,angle)) checkedOffset(center,angleComponents(angle),radius);
  }
  // Tangent arrow length is bounded by the angular span at each endpoint.
  const arrowLength = Math.min(textHeight*0.55,radius*Math.min(sweepAngle*(Math.PI/720),0.25));
  if (!(arrowLength*0.3 > 0)) throw new Error(precisionMessage);
  const arrow = (tip: Point,axis: Point,sign: number): Triangle => {
    const base = checkedOffset(tip,leftNormal(axis),sign*arrowLength);
    return [tip,checkedOffset(base,axis,arrowLength*0.3),checkedOffset(base,axis,-arrowLength*0.3)];
  };
  return {dimensionLine,arrows:[arrow(start,startAxis,1),arrow(end,endAxis,-1)],
    middle:checkedOffset(center,middleAxis,radius),middleAxis,rotation:readableAngle(middleAngle+90)};
}

function arcLengthFrame(source: CurvedDimensionSource, span: ArcLengthSpan) {
  if (!(span.start >= 0 && span.start < span.end && span.end <= 1)) {
    throw new Error("Arc length span needs increasing source parameters between 0 and 1.");
  }
  const geometry = curvedDimensionGeometry(source);
  const {center,radius,startAngle,signedSweep,pointAt} = geometry;
  const forward = signedSweep > 0;
  const first = pointAt(span.start);
  const last = pointAt(span.end);
  const middle = pointAt(span.start+(span.end-span.start)/2);
  const start = forward ? first : last, end = forward ? last : first;
  const ccwStart = normalizeAngle(startAngle+signedSweep*(forward ? span.start : span.end));
  const radians = source.kind === "arc" ? Math.abs(signedSweep)*(Math.PI/180) : 4*Math.atan(Math.abs(source.bulge));
  const sweepAngle = Math.abs(signedSweep)*(span.end-span.start);
  if (!arcChordIsRepresentable(start,end,radius,ccwStart,sweepAngle) ||
      !arcChordIsRepresentable(start,middle,radius,ccwStart,sweepAngle/2) ||
      !arcChordIsRepresentable(middle,end,radius,ccwStart+sweepAngle/2,sweepAngle/2)) {
    throw new Error("The arc length source span cannot be distinguished at these coordinates. Pick a wider span or move nearer the origin.");
  }
  const measurement = radius*(radians*(span.end-span.start));
  if (!(measurement > 0) || !Number.isFinite(measurement)) throw new Error(precisionMessage);
  return {center,radius,sweepAngle,measurement,
    startAngle:ccwStart,start,end,
    sourceNodes:[center,first,last] as const,witnesses:[center,first,middle,last] as const};
}

export function arcLengthDimensionFromSource(
  source: CurvedDimensionSource, placement: Point, textHeight: number,
  span: ArcLengthSpan = fullArcLengthSpan, symbol: ArcLengthSymbol = "before",
): ArcLengthDimensionStyle & {kind:"dimension"} {
  const snapshot = snapshotRadialSource(source);
  const dimension = {kind:"dimension",mode:"arc-length",source:snapshot,span:{...span},symbol,
    placement:{...placement},textHeight,fontId:CAD_TEXT_FONT} as const;
  dimensionLayout(dimension);
  return dimension;
}

function arcLengthLayout(style: ArcLengthDimensionStyle): SpanDimensionLayout {
  const {source,span,symbol,placement,textHeight,fontId} = style;
  if (symbol !== "before" && symbol !== "above" && symbol !== "none") throw new Error("Choose a valid arc length symbol position.");
  const sourceArc = arcLengthFrame(source,span);
  const {center,startAngle,sweepAngle,measurement,sourceNodes} = sourceArc;
  const radius = Math.hypot(placement.x-center.x,placement.y-center.y);
  if (radius === 0) throw new Error("Arc length placement must differ from the source center.");
  const {dimensionLine,arrows,middle,middleAxis,rotation} = dimensionArc(center,radius,startAngle,sweepAngle,textHeight);
  const extensions: Segment[] = [];
  if (radius !== sourceArc.radius) {
    if (!equal(sourceArc.start,dimensionLine.start)) extensions.push([sourceArc.start,dimensionLine.start]);
    if (!equal(sourceArc.end,dimensionLine.end)) extensions.push([sourceArc.end,dimensionLine.end]);
  }
  const numeric = numberLabel(measurement);
  const text = symbol === "none" ? numeric : arcCapSign+numeric;
  const labelStyle = {position:zeroPoint,text,height:textHeight,rotation,handedness:1 as const,fontId};
  const local = layoutArcCapLabel(labelStyle,numeric,symbol,checkedOffset);
  const label = placedArcLabel(labelStyle,local,middle,middleAxis,radius,radius < sourceArc.radius);
  return {kind:"span",measurement,measurementUnit:"drawing",center,sourceNodes,
    dimensionLine,extensions,arcExtensions:[],arrows,label};
}

export function joggedRadiusDimensionFromLocal(
  source: RadialSource, aimAngle: number, aimDistance: number, localOverride: Point, localJog: Point, textHeight: number,
  jogAngle = defaultJogAngle, extension: RadialExtensionStyle = defaultRadialExtension, jogSide: Handedness = 1,
): JoggedRadiusDimensionStyle & {kind:"dimension"} {
  const snapshot = snapshotRadialSource(source);
  const dimension = {kind:"dimension",mode:"jogged-radius",source:snapshot,aimAngle,aimDistance,
    localOverride:{...localOverride},localJog:{...localJog},jogAngle,jogSide,extension:{...extension},
    textHeight,fontId:CAD_TEXT_FONT} as const;
  dimensionLayout(dimension);
  return dimension;
}

export function joggedRadiusDimensionFromSource(
  source: RadialSource, overrideCenter: Point, placement: Point, jogPick: Point, textHeight: number,
  jogAngle = defaultJogAngle, extension: RadialExtensionStyle = defaultRadialExtension, jogSide: Handedness = 1,
): JoggedRadiusDimensionStyle & {kind:"dimension"} {
  const {center,length,axis,rim} = radialAim(source,placement);
  if (![overrideCenter,jogPick].every(point=>Number.isFinite(point.x) && Number.isFinite(point.y))) throw new Error(precisionMessage);
  const ray = exactDelta(placement,center);
  const squaredLength = exactDot(ray,ray);
  const axisComponent = ray.x || ray.y;
  function resolve(amount: bigint): number {
    if (amount === 0n) return 0;
    if (ray.x === 0n || ray.y === 0n) {
      return roundLatticeRatio(amount,axisComponent < 0n ? -axisComponent : axisComponent);
    }
    const magnitude = latticeLength(amount**2n,squaredLength);
    return amount < 0n ? -magnitude : magnitude;
  }
  const localPoint = (point: Point): Point => {
    const arm = exactDelta(point,center);
    return {x:resolve(exactDot(ray,arm)),y:resolve(exactCross(ray,arm))};
  };
  const result = joggedRadiusDimensionFromLocal(source,rayAngle(axis),length,
    localPoint(overrideCenter),localPoint(jogPick),textHeight,jogAngle,extension,jogSide);
  const draw = dimensionLayout(result).jog!;
  verifyDimensionVector(subtract(draw.overrideCenter,center),subtract(overrideCenter,center));
  verifyDimensionVector(subtract(draw.jogPick,center),subtract(jogPick,center));
  verifyDimensionVector(subtract(draw.placement,center),subtract(placement,center));
  verifyDimensionVector(subtract(draw.rim,draw.overrideCenter),subtract(rim,overrideCenter));
  return result;
}

function localJogLegPoints(override: Point, radius: number, jogX: number, angle: number, side: Handedness, textHeight: number) {
  const rim = {x:radius,y:0};
  const longitudinal = radius-override.x;
  const direction = Math.sign(longitudinal);
  const travel = {x:direction,y:0};
  const normal = leftNormal(travel);
  const length = Math.abs(longitudinal);
  if (!Number.isFinite(length)) throw new Error(precisionMessage);
  const station = (jogX-override.x)*direction;
  const roomError = "The jog needs room between its display origin and rim. Move the jog or display origin, or increase the jog angle.";
  if (!(station > 0 && station < length)) throw new Error(roomError);
  const trig = angleComponents(angle);
  const cotangent = trig.x/trig.y;
  if (override.y !== 0) {
    const halfRun = Math.abs(override.y)*cotangent/2;
    if (!(station-halfRun >= 0 && station+halfRun < length)) throw new Error(roomError);
    const before = checkedOffset({x:jogX,y:override.y},travel,-halfRun);
    const after = checkedOffset({x:jogX,y:0},travel,halfRun);
    if (equal(after,rim)) throw new Error(roomError);
    verifyDimensionVector(subtract(after,before),{x:2*halfRun*direction,y:-override.y});
    return {travel,collinear:false,midpoint:midpoint(before,after),
      legs:equal(override,before) ? [override,after] : [override,before,after]};
  }

  // A collinear override has no second track. Return to the true line
  // around a real, centered transverse mark, also at a 90° jog angle.
  const paddingFactor = 2*cotangent+1;
  const height = Math.min(textHeight*0.35,Math.min(station,length-station)/(2*paddingFactor));
  if (!(height > 0)) throw new Error(precisionMessage);
  const run = height*cotangent;
  const rise = height*side;
  const middle = {x:jogX,y:0};
  const waypoints = [[-2*run-height,0],[-run-height,rise],[-run,rise],
    [run,-rise],[run+height,-rise],[2*run+height,0]] as const;
  const points = waypoints.map(([along,across]) => checkedOffset(checkedOffset(middle,travel,along),normal,across));
  return {travel,collinear:true,midpoint:middle,legs:[override,...points]};
}

function localJogRimSupport(legs: readonly Point[], rim: Point, placement: Point, base: Point, travel: Point, collinear: boolean): DimensionPath {
  const last = legs.at(-1)!;
  const station = (point: Point) => (point.x-rim.x)*travel.x;
  const atBend = station(last);
  const ordered = [rim,placement,base].map(point => ({point,station:station(point)}))
    .sort((a,b) => a.station-b.station);
  const unique = (points: readonly Point[]) => points.filter((point,index) => !index || !equal(points[index-1],point));
  const far = ordered.filter(item => item.station >= atBend).map(item => item.point);
  if (collinear) {
    // Both longitudinal tails are on the true track. Keep the gap
    // between the jog knees and extend only the existing outer tails.
    const origin = station(legs[0]);
    const leading = ordered.filter(item => item.station < origin).map(item => item.point);
    return {kind:"path",points:unique([...leading,...legs,...far]),branches:[]};
  }
  const near = ordered.filter(item => item.station < atBend).map(item => item.point).reverse();
  return {kind:"path",points:unique([...legs,...far]),branches:near.length ? [unique([last,...near])] : []};
}

function joggedRadiusLabel(
  style: TextStyle, placement: Point, path: DimensionPath, arrow: Triangle, arcs: readonly ArcOutline[],
): LayoutFacts["label"] {
  const ink = layoutText(style,"center");
  const writing = angleComponents(style.rotation);
  const normal = leftNormal(writing);
  const project = (point: Point) => ({x:dot(point,writing),y:dot(point,normal)});
  const box = projectedInkBounds(ink.paths,project);
  let low = 0, high = 0;
  const consider = (points: readonly Point[]) => {
    const projected = points.map(point => project(subtract(point,placement)));
    const x = projected.map(point => point.x);
    if (Math.min(...x) > box.maxX || Math.max(...x) < box.minX) return;
    const y = projected.map(point => point.y);
    low = Math.min(low,...y);
    high = Math.max(high,...y);
  };
  for (const points of [path.points,...path.branches]) {
    for (let index=1;index<points.length;index++) consider([points[index-1],points[index]]);
  }
  consider(arrow);
  for (const arc of arcs) {
    const candidates = [arc.start,arc.end];
    for (const angle of [style.rotation,style.rotation+90,style.rotation+180,style.rotation+270]) {
      if (includesArcAngle(arc,angle)) candidates.push(checkedOffset(arc.center,angleComponents(angle),arc.radius));
    }
    consider(candidates);
  }
  const gap = style.height*0.35;
  const above = high-box.minY+gap;
  const below = low-box.maxY-gap;
  const displacement = above <= -below ? above : below;
  return translatedLabel({...style,position:checkedOffset(placement,normal,displacement)},ink);
}

function joggedRadiusLayout(style: JoggedRadiusDimensionStyle): SpanDimensionLayout {
  const {source,aimAngle,aimDistance,localOverride,localJog,jogAngle,jogSide,textHeight,fontId,extension} = style;
  if (!(jogAngle >= 5 && jogAngle <= 90)) throw new Error("Jog angle must be between 5° and 90°.");
  if (jogSide !== 1 && jogSide !== -1) throw new Error("Jog orientation must be normal or reflected.");
  if (!(aimAngle >= 0 && aimAngle < 360 && aimDistance > 0 && Number.isFinite(aimDistance))) throw new Error("The jog needs a valid radial aim.");
  if (![localOverride,localJog].every(point=>Number.isFinite(point.x) && Number.isFinite(point.y))) throw new Error(precisionMessage);
  const frame = radialSourceFrame(source);
  const {center,radius} = frame;
  const geometry = localJogLegPoints(localOverride,radius,localJog.x,jogAngle,jogSide,textHeight);
  const rimLocal = {x:radius,y:0}, placementLocal = {x:aimDistance,y:0};
  const side = Math.sign(aimDistance-radius) || -geometry.travel.x;
  const terminalRoom = (radius-geometry.legs.at(-1)!.x)*geometry.travel.x;
  const arrowLength = Math.min(radialArrowLength(textHeight,radius),
    geometry.collinear && side*geometry.travel.x < 0 ? terminalRoom : Infinity);
  if (!(arrowLength*0.3 > 0)) throw new Error(precisionMessage);
  const arrowBase = checkedOffset(rimLocal,{x:side,y:0},arrowLength);
  const localPath = localJogRimSupport(geometry.legs,rimLocal,placementLocal,arrowBase,geometry.travel,geometry.collinear);

  const axis = angleComponents(aimAngle);
  const mappedCenter = affinePoint(center);
  const project = (point: Point) => roundedPoint(affineTransformOffset(point,zeroPoint,mappedCenter,1,axis.x,axis.y,1));
  const mapPath = (points: readonly Point[]) => {
    const result = points.map(project);
    for (let index=1;index<points.length;index++) {
      const delta = subtract(points[index],points[index-1]);
      const worldDelta = {x:delta.x*axis.x-delta.y*axis.y,y:delta.x*axis.y+delta.y*axis.x};
      verifyDimensionVector(subtract(result[index],result[index-1]),worldDelta);
    }
    return result;
  };
  const dimensionLine: DimensionPath = {kind:"path",points:mapPath(localPath.points),branches:localPath.branches.map(mapPath)};
  const rim = project(rimLocal), placement = project(placementLocal), overrideCenter = project(localOverride);
  const jogPick = project(localJog), jogMidpoint = project(geometry.midpoint);
  const arrow = arrowhead(rim,project(arrowBase),leftNormal(axis),arrowLength);
  const boundaryUncertainty = radialBoundaryUncertainty(placement,aimDistance);
  const arcExtensions = radialArcExtensions(frame,extension,[{point:rim,direction:axis,boundaryUncertainty}]);
  const labelStyle = {position:zeroPoint,text:"R"+numberLabel(radius),height:textHeight,rotation:readableAngle(aimAngle),
    handedness:1 as const,fontId};
  const label = joggedRadiusLabel(labelStyle,placement,dimensionLine,arrow,arcExtensions);
  return {kind:"span",measurement:radius,measurementUnit:"drawing",center,dimensionLine,
    extensions:[],arcExtensions,arrows:[arrow],label,sourceNodes:[overrideCenter,rim,jogMidpoint],
    jog:{trueCenter:center,overrideCenter,rim,midpoint:jogMidpoint,placement,jogPick}};
}

function ordinateBasis(datum: OrdinateDatum): Readonly<{x:Point;y:Point}> {
  if (!(datum.rotation >= 0 && datum.rotation < 360) || (datum.handedness !== 1 && datum.handedness !== -1)) {
    throw new Error("Ordinate datum needs a heading in [0°, 360°) and a valid orientation.");
  }
  const x = angleComponents(datum.rotation);
  return {x,y:{x:-datum.handedness*x.y,y:datum.handedness*x.x}};
}

function projectedDistance(point: Point, origin: Point, axis: Point): number {
  const delta = exactDelta(point,origin);
  const numerator = delta.x*lattice(axis.x)+delta.y*lattice(axis.y);
  const projection = roundLatticeRatio(numerator,lattice(1));
  if (projection === 0 && numerator !== 0n) throw new Error(precisionMessage);
  return projection;
}

function ordinateLocal(point: Point, origin: Point, basis: ReturnType<typeof ordinateBasis>): Point {
  if (![point,origin].every(item => Number.isFinite(item.x) && Number.isFinite(item.y))) throw new Error(precisionMessage);
  return {x:projectedDistance(point,origin,basis.x),y:projectedDistance(point,origin,basis.y)};
}

function verifyDimensionVector(actual: Point, expected: Point): void {
  const length = Math.hypot(expected.x,expected.y);
  if (length === 0) {
    if (actual.x !== 0 || actual.y !== 0) throw new Error(precisionMessage);
    return;
  }
  if (!Number.isFinite(length) ||
      !(Math.hypot(actual.x/length-expected.x/length,actual.y/length-expected.y/length) <= Math.sqrt(Number.EPSILON))) {
    throw new Error(precisionMessage);
  }
}

export function ordinateDimensionFromLocal(
  mode: OrdinateAxis | "auto", datum: OrdinateDatum, localFeature: Point, localLeader: Point, textHeight: number,
): OrdinateDimensionStyle & {kind:"dimension"} {
  if (![localFeature,localLeader].every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    throw new Error(precisionMessage);
  }
  const delta = exactDelta(localLeader,localFeature);
  // Compare the authored deltas before binary64 subtraction can round a
  // distinguishable larger coordinate onto an apparent tie.
  const magnitude = (value: bigint) => value < 0n ? -value : value;
  const axis = mode === "auto" ? (magnitude(delta.y) > magnitude(delta.x) ? "x" : "y") : mode;
  if (axis !== "x" && axis !== "y") throw new Error("Choose Auto, X or Y for the ordinate axis.");
  const dimension = {kind:"dimension",mode:"ordinate",datum:{...datum,origin:{...datum.origin}},
    localFeature:{...localFeature},localLeader:{...localLeader},axis,textHeight,fontId:CAD_TEXT_FONT} as const;
  dimensionLayout(dimension);
  return dimension;
}

export function ordinateDimensionFromPoints(
  mode: OrdinateAxis | "auto", datum: OrdinateDatum, feature: Point, placement: Point, textHeight: number,
): OrdinateDimensionStyle & {kind:"dimension"} {
  const basis = ordinateBasis(datum);
  const localFeature = ordinateLocal(feature,datum.origin,basis);
  const localLeader = ordinateLocal(placement,datum.origin,basis);
  const dimension = ordinateDimensionFromLocal(mode,datum,localFeature,localLeader,textHeight);
  const {leader} = dimensionLayout(dimension);
  verifyDimensionVector(subtract(leader[0],datum.origin),subtract(feature,datum.origin));
  verifyDimensionVector(subtract(leader.at(-1)!,datum.origin),subtract(placement,datum.origin));
  verifyDimensionVector(subtract(leader.at(-1)!,leader[0]),subtract(placement,feature));
  return dimension;
}

function ordinateLayout(style: OrdinateDimensionStyle): OrdinateLayout {
  const {datum,localFeature,localLeader,axis,textHeight,fontId} = style;
  if (equal(localFeature,localLeader)) throw new Error("Choose a leader endpoint different from the feature.");
  if (![datum.origin,localFeature,localLeader].every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) {
    throw new Error(precisionMessage);
  }
  const basis = ordinateBasis(datum);
  const project = (point: Point) => roundedPoint(affineTransformOffset(
    point,zeroPoint,affinePoint(datum.origin),1,basis.x.x,basis.x.y,datum.handedness,
  ));
  const direction = (point: Point): Point => ({
    x:point.x*basis.x.x+point.y*basis.y.x,y:point.x*basis.x.y+point.y*basis.y.y,
  });
  const feature = project(localFeature);
  const placement = project(localLeader);
  const delta = subtract(localLeader,localFeature);
  verifyDimensionVector(subtract(feature,datum.origin),direction(localFeature));
  verifyDimensionVector(subtract(placement,datum.origin),direction(localLeader));
  verifyDimensionVector(subtract(placement,feature),direction(delta));

  const perpendicular = axis === "x" ? "y" : "x";
  const lateral = delta[axis];
  const primary = delta[perpendicular];
  const side = primary < 0 ? -1 : 1;
  const primaryAxis = basis[perpendicular];
  const approach = {x:primaryAxis.x*side,y:primaryAxis.y*side};

  let leader: readonly Point[] = [feature,placement];
  if (lateral !== 0) {
    const reach = Math.min(textHeight,primary === 0 ? Math.abs(lateral)/2 : Math.abs(primary)/3);
    if (!(reach > 0)) throw new Error(precisionMessage);
    const first = checkedOffset(feature,approach,reach);
    const last = checkedOffset(placement,approach,-reach);
    const middle = {...delta,[perpendicular]:primary-side*2*reach};
    verifyDimensionVector(subtract(last,first),direction(middle));
    leader = [feature,first,last,placement];
  }

  const measurement = Math.abs(localFeature[axis]);
  const text = numberLabel(measurement);
  const rotation = readableAngle(rayAngle(primaryAxis));
  const styleAtOrigin = {position:zeroPoint,text,height:textHeight,rotation,handedness:1 as const,fontId};
  const localLabel = layoutText(styleAtOrigin,"center");
  const position = checkedOffset(placement,approach,localLabel.advance/2+textHeight*0.35);
  const label = translatedLabel({...styleAtOrigin,position},localLabel);
  return {kind:"ordinate",measurementUnit:"drawing",measurement,localFeature,localLeader,leader,label,
    sourceNodes:[datum.origin,feature]};
}

export function dimensionPlacement(style: DimensionStyle): Point {
  if (style.mode === "ordinate") return dimensionLayout(style).leader.at(-1)!;
  if (style.mode === "jogged-radius") return dimensionLayout(style).jog!.placement;
  return style.placement;
}

export function retainedDimensionValue(before: number, after: number, factor: number, tolerance: number): boolean {
  const expected = before*factor;
  if (before === 0) return after === 0;
  return Number.isFinite(expected) && expected !== 0 && Math.abs(after/expected-1) <= tolerance;
}

export function dimensionLayout(style: SpanDimensionStyle): SpanDimensionLayout;
export function dimensionLayout(style: OrdinateDimensionStyle): OrdinateLayout;
export function dimensionLayout(style: DimensionStyle): DimensionLayout;
export function dimensionLayout(style: DimensionStyle): DimensionLayout {
  const cached = cache.get(style);
  if (cached) return cached;
  if (!Number.isFinite(style.textHeight) || style.textHeight <= 0) throw new Error("Dimension text height must be positive.");
  const result = style.mode === "ordinate" ? ordinateLayout(style) : style.mode === "angular" ? angularLayout(style) :
    style.mode === "arc-length" ? arcLengthLayout(style) : style.mode === "jogged-radius" ? joggedRadiusLayout(style) :
    isRadialDimension(style) ? radialLayout(style) : linearLayout(style);
  const anchors: readonly object[] = [
    ...(style.mode === "ordinate" ? [style.datum,style.datum.origin,style.localFeature,style.localLeader] :
      "source" in style ? [style.source,...Object.values(style.source).filter(value => typeof value === "object")]
        : [style.start,style.end]),
    ...("placement" in style ? [style.placement] : []),
    ...(isRadialDimension(style) ? [style.extension] : []),
    ...(style.mode === "arc-length" ? [style.span] : []),
    ...(style.mode === "jogged-radius" ? [style.localOverride,style.localJog,style.extension] : []),
    ...(style.mode === "angular" && style.source.kind === "line-pair" ?
      [style.source.first.start,style.source.first.end,style.source.second.start,style.source.second.end] : []),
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

function linearAxes(style: LinearDimensionStyle) {
  const delta = subtract(style.end,style.start);
  const length = Math.hypot(delta.x,delta.y);
  if (!Number.isFinite(length)) throw new Error("Dimension origin separation exceeds the numeric range.");
  if (length === 0) throw new Error("Dimension extension origins must differ.");
  const axis = style.mode === "aligned" ? {x:delta.x/length,y:delta.y/length} : angleComponents(style.angle);
  return {delta,length,axis,normal:leftNormal(axis)};
}

function linearOffsets(style: LinearDimensionStyle, normal: Point) {
  const {start,end,placement,textHeight} = style;
  const first = style.mode === "aligned" ? alignedNormalDistance(start,end,placement,normal)
    : linearNormalDistance(start,placement,normal,textHeight);
  const second = style.mode === "aligned" ? first : linearNormalDistance(end,placement,normal,textHeight);
  return {first,second};
}

export function linearDimensionFrame(style: LinearDimensionStyle) {
  const layout = dimensionLayout(style);
  if (layout.dimensionLine.kind !== "segment" || !layout.linear) throw new Error("The selected dimension needs a straight dimension line.");
  const {axis,sourceOffsets} = layout.linear;
  const angle = style.mode === "linear" ? style.angle : rayAngle(axis)%180;
  const fixedAxis = angleComponents(angle);
  const sign = dot(axis,fixedAxis) < 0 ? -1 : 1;
  const oriented = {x:axis.x*sign,y:axis.y*sign};
  return {angle,axis:oriented,normal:leftNormal(oriented),line:layout.dimensionLine,measurement:layout.measurement,
    sourceOffsets:{first:sourceOffsets.first*sign || 0,second:sourceOffsets.second*sign || 0}};
}

export function linearSeriesDimension(
  frame: ReturnType<typeof linearDimensionFrame>, anchor: Point, target: Point,
  linePoint: Point, textHeight: number, placementStep = 0,
) {
  const placement = checkedOffset(linePoint,frame.normal,placementStep);
  const shape = {kind:"dimension",mode:"linear",start:{...anchor},end:{...target},
    angle:frame.angle,placement:{...placement},textHeight,fontId:CAD_TEXT_FONT} as const;
  const made = dimensionLayout(shape);
  if (made.dimensionLine.kind !== "segment") throw new Error("Expected a linear dimension line.");
  const sourceHeading = angleComponents(frame.angle);
  const precision = Math.sqrt(Number.EPSILON);
  const tolerance = Math.min(frame.measurement,made.measurement,textHeight)*precision;
  const expected = Math.abs(projectedDistance(target,anchor,frame.axis));
  const normalError = (point: Point) => Math.abs(projectedDistance(point,linePoint,frame.normal)-placementStep);
  const referenceDrift = Math.abs(projectedDistance(frame.line.end,frame.line.start,leftNormal(sourceHeading)));
  if (!retainedDimensionValue(expected,made.measurement,1,precision) || referenceDrift > tolerance ||
      [made.dimensionLine.start,made.dimensionLine.end].some(point =>
        normalError(point) > tolerance || (placementStep !== 0 && normalError(point) > Math.abs(placementStep)*precision))) {
    throw new Error("The new dimension cannot preserve the source dimension line at this coordinate precision. Move it nearer the origin or adjust its geometry.");
  }
  return {shape,linePoint:made.dimensionLine.start};
}

function linearLayout(style: LinearDimensionStyle): SpanDimensionLayout {
  const {start,end,textHeight} = style;
  const {delta,length,axis,normal} = linearAxes(style);
  const signedMeasurement = style.mode === "aligned" ? length : dot(delta, axis);
  const measurement = Math.abs(signedMeasurement);
  if (!Number.isFinite(measurement) || measurement === 0) throw new Error("Dimension needs a nonzero projected distance.");

  const {first:firstOffset,second:lastOffset} = linearOffsets(style,normal);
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
  return {kind:"span",measurement,measurementUnit:"drawing",dimensionLine:segmentLine(line),extensions,arcExtensions:[],arrows,label,
    linear:{axis,sourceOffsets:{first:firstOffset,second:lastOffset}}};
}
