import { alongAxis } from "./analytic.ts";
import { vectorPathCommandCost } from "./ink-geometry.ts";
import { LayoutCache } from "./layout-cache.ts";
import type { Font, Path, PathCommand } from "fontkit";
import { create, registerFormat } from "fontkit/core";
import { WOFFFont } from "fontkit/formats/WOFFFont";
import { fontAssets } from "#cad-font-assets";
import { angleComponents } from "./angles.ts";
import type { Handedness } from "./orientation.ts";
import type { Point } from "./cad.ts";

registerFormat(WOFFFont);

export const CAD_TEXT_FONT = "noto-sans-regular-5.3.0";
export const TEXT_LIMIT = 2048;
export type TextStyle = Readonly<{
  position: Point;
  text: string;
  height: number;
  rotation: number;
  handedness: Handedness;
  fontId: typeof CAD_TEXT_FONT;
}>;
export type InkPath = Readonly<Pick<Path, "commands" | "bbox">>;
export type TextLayout = Readonly<{ paths: readonly InkPath[]; min: Point; max: Point; advance: number }>;

const allowedScripts = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Common}\p{Script=Inherited}]+$/u;
const singleLine = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const cache = new LayoutCache<TextStyle, TextLayout>(8 * 1024 * 1024);

export function glyphPathCost(paths: TextLayout["paths"]): number {
  let cost = 0;
  for (const path of paths) for (const command of path.commands) cost += vectorPathCommandCost(command.args.length);
  return cost;
}
let fonts: Font[] | undefined;

export class UnsupportedTextError extends Error {}

function bundledFonts(): Font[] {
  return fonts ??= fontAssets().map(bytes => {
    const font = create(bytes);
    if (!("layout" in font) || !Number.isFinite(font.capHeight) || font.capHeight <= 0) {
      throw new Error("Could not open the bundled Noto Sans font.");
    }
    return font;
  });
}

function unsupported(segment: string) {
  const codePoints = Array.from(segment, character => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
  return new UnsupportedTextError(`Unsupported text glyph (${codePoints.join(" ")}). Use characters available in the bundled Latin, Greek and Cyrillic font.`);
}

function shapeRuns(source: string) {
  if (!source.trim()) throw new UnsupportedTextError("Text needs at least one visible character.");
  if (source.length > TEXT_LIMIT) throw new UnsupportedTextError(`Text may contain at most ${TEXT_LIMIT} UTF-16 code units.`);
  if (singleLine.test(source)) throw new UnsupportedTextError("Text must be one line without control characters.");
  const fonts = bundledFonts();
  const runs: { font: Font; text: string }[] = [];
  for (const { segment } of graphemes.segment(source)) {
    const normalized = segment.normalize("NFC");
    if (!allowedScripts.test(normalized)) throw unsupported(segment);
    const codePoints = Array.from(normalized, char => char.codePointAt(0)!);
    const font = fonts.find(candidate => codePoints.every(code => candidate.hasGlyphForCodePoint(code)));
    if (!font) throw unsupported(segment);
    const last = runs.at(-1);
    if (last?.font === font) last.text += normalized;
    else runs.push({ font, text: normalized });
  }
  return runs;
}

export function layoutText(style: TextStyle, alignment: "left" | "center" = "left"): TextLayout {
  const cached = alignment === "left" ? cache.get(style) : undefined;
  if (cached) return cached;
  const { x: cos, y: sin } = angleComponents(style.rotation);
  const paths: Path[] = [];
  const handedness = style.handedness;
  const runs = shapeRuns(style.text).map(({ font, text }) => {
    const run = font.layout(text, undefined, undefined, undefined, "ltr");
    const factor = style.height / font.capHeight;
    return { text, run, factor };
  });
  const totalAdvance = runs.reduce((sum, { run, factor }) => sum + run.advanceWidth * factor, 0);
  let advance = alignment === "center" ? -totalAdvance / 2 : 0;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { text, run, factor } of runs) {
    for (const [index, glyph] of run.glyphs.entries()) {
      if (glyph.id === 0) throw unsupported(text);
      const position = run.positions[index];
      const x = advance + position.xOffset * factor;
      const y = position.yOffset * factor * handedness;
      advance += position.xAdvance * factor;
      const glyphPath = glyph.path;
      if (!glyphPath.commands.length) continue;
      const path = glyphPath.transform(
        factor * cos, factor * sin, -factor * sin * handedness, factor * cos * handedness,
        style.position.x + x * cos - y * sin, style.position.y + x * sin + y * cos,
      );
      if (path.commands.some(command => command.args.some(value => !Number.isFinite(value)))) {
        throw new Error("Text exceeds the numeric range.");
      }
      const bound = path.bbox;
      minX = Math.min(minX, bound.minX);
      minY = Math.min(minY, bound.minY);
      maxX = Math.max(maxX, bound.maxX);
      maxY = Math.max(maxY, bound.maxY);
      paths.push(path);
    }
  }
  if (!paths.length) throw new UnsupportedTextError("Text needs at least one visible character.");
  if (![minX, minY, maxX, maxY, totalAdvance].every(Number.isFinite) || minX === maxX || minY === maxY) {
    throw new Error("Text outline exceeds available coordinate precision.");
  }
  const result = { paths, min: { x: minX, y: minY }, max: { x: maxX, y: maxY }, advance: totalAdvance };
  if (alignment === "left" && Object.isFrozen(style) && Object.isFrozen(style.position)) {
    cache.set(style, result, 1024 + glyphPathCost(paths));
  }
  return result;
}

export function textFramePoints(style: TextStyle): readonly [Point, Point] {
  const direction = angleComponents(style.rotation);
  const { advance } = layoutText(style);
  return [
    alongAxis(style.position, direction, advance),
    alongAxis(style.position, { x: -direction.y, y: direction.x }, style.height * style.handedness),
  ];
}

const svgCommand: Record<PathCommand["command"], string> = {
  moveTo: "M", lineTo: "L", quadraticCurveTo: "Q", bezierCurveTo: "C", closePath: "Z",
};

export function projectTextPaths(paths: readonly InkPath[], project: (point: Point) => Point): string | undefined {
  const commands: string[] = [];
  for (const path of paths) {
    for (const command of path.commands) {
      let value = svgCommand[command.command];
      for (let index = 0; index < command.args.length; index += 2) {
        const projected = project({ x: command.args[index], y: command.args[index + 1] });
        if (!Number.isFinite(projected.x) || !Number.isFinite(projected.y)) return;
        value += ` ${projected.x} ${projected.y}`;
      }
      commands.push(value);
    }
  }
  return commands.join(" ");
}
