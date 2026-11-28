import { LayoutCache } from "./layout-cache.ts";
import { angleComponents, readableAngle } from "./angles.ts";
import type { Point } from "./cad.ts";
import { CAD_TEXT_FONT, glyphPathCost, layoutText, type TextStyle } from "./typography.ts";

type DimensionFacts = Readonly<{
  start: Point;
  end: Point;
  placement: Point;
  textHeight: number;
  fontId: typeof CAD_TEXT_FONT;
}>;

export type DimensionStyle = DimensionFacts & (
  | Readonly<{ mode: "aligned" }>
  | Readonly<{ mode: "linear"; angle: number }>
);

export type DimensionOrientation = "aligned" | "horizontal" | "vertical";
type Segment = readonly [Point, Point];
type Triangle = readonly [Point, Point, Point];
type DimensionLayout = Readonly<{
  measurement: number;
  line: Segment;
  extensions: readonly Segment[];
  arrows: readonly Triangle[];
  label: TextStyle & ReturnType<typeof layoutText>;
}>;

const cache = new LayoutCache<DimensionStyle, DimensionLayout>(2 * 1024 * 1024);
const dimensionDigits = 10;
const dimensionLabelSymbols = "0123456789.e+-";

export function dimensionLabelGlyphBudget(): number {
  const worstSymbol = Math.max(...Array.from(dimensionLabelSymbols, text => glyphPathCost(layoutText({
    position: { x: 0, y: 0 }, text, height: 1, rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT,
  }).paths)));
  // Positive finite Number.toString() uses at most 21 fixed-format digits;
  // exponent notation needs the significant digits, point, e, sign and exponent.
  return worstSymbol * Math.max(21, dimensionDigits + 6);
}
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const offset = (p: Point, axis: Point, length: number): Point => ({ x: p.x + axis.x * length, y: p.y + axis.y * length });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

export function dimensionFromPoints(
  orientation: DimensionOrientation, start: Point, end: Point, placement: Point, textHeight: number,
): DimensionStyle & { kind: "dimension" } {
  const facts = { kind: "dimension", start, end, placement, textHeight, fontId: CAD_TEXT_FONT } as const;
  if (orientation === "aligned") return { ...facts, mode: "aligned" };
  if (orientation === "horizontal" || orientation === "vertical") {
    return { ...facts, mode: "linear", angle: orientation === "horizontal" ? 0 : 90 };
  }
  throw new Error("Dimension orientation must be aligned, horizontal or vertical.");
}

export function dimensionLayout(style: DimensionStyle): DimensionLayout {
  const cached = cache.get(style);
  if (cached) return cached;
  const { start, end, placement, textHeight } = style;
  const delta = subtract(end, start);
  const length = Math.hypot(delta.x, delta.y);
  if (!Number.isFinite(length)) throw new Error("Dimension origin separation exceeds the numeric range.");
  if (length === 0) throw new Error("Dimension extension origins must differ.");
  if (!Number.isFinite(textHeight) || textHeight <= 0) throw new Error("Dimension text height must be positive.");
  const axis = style.mode === "aligned" ? { x: delta.x / length, y: delta.y / length } : angleComponents(style.angle);
  const normal = { x: -axis.y, y: axis.x };
  const signedMeasurement = style.mode === "aligned" ? length : dot(delta, axis);
  const measurement = Math.abs(signedMeasurement);
  if (!Number.isFinite(measurement) || measurement === 0) throw new Error("Dimension needs a nonzero projected distance.");

  const firstOffset = dot(subtract(placement, start), normal);
  const lastOffset = dot(subtract(placement, end), normal);
  const first = offset(start, normal, firstOffset);
  const last = offset(first, axis, signedMeasurement);
  if (equal(first, last)) throw new Error("Dimension line is below available coordinate precision.");
  const line: Segment = [first, last];

  const extension = (origin: Point, onLine: Point, distance: number): Segment | undefined => {
    if (distance === 0) return;
    const sign = Math.sign(distance);
    const gap = Math.min(textHeight * 0.2, Math.abs(distance) / 2);
    return [offset(origin, normal, sign * gap), offset(onLine, normal, sign * textHeight * 0.25)];
  };
  const extensions = [extension(start, first, firstOffset), extension(end, last, lastOffset)]
    .filter((segment): segment is Segment => segment !== undefined);

  const arrowLength = Math.min(textHeight * 0.55, measurement / 4);
  const arrow = (tip: Point, towards: number): Triangle => {
    const base = offset(tip, axis, towards * arrowLength);
    return [tip, offset(base, normal, arrowLength * 0.3), offset(base, normal, -arrowLength * 0.3)];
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
    position: offset(offset(first, axis, signedMeasurement / 2), above, textHeight * 0.35),
    text: String(Number(measurement.toPrecision(dimensionDigits))), height: textHeight, rotation, handedness: 1 as const, fontId: style.fontId,
  };
  const label = { ...labelStyle, ...layoutText(labelStyle, "center") };
  const result = { measurement, line, extensions, arrows, label };
  if (Object.isFrozen(style) && [start, end, placement].every(Object.isFrozen)) {
    cache.set(style, result, 4096 + glyphPathCost(label.paths));
  }
  return result;
}
