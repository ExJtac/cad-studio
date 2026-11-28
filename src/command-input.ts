import type { Point } from "./cad.ts";

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

export function scalar(text: string): number {
  const value = Number(text);
  if (!decimal.test(text) || !Number.isFinite(value)) throw new Error(`Invalid number "${text}".`);
  return value;
}

export function parsePoint(token: string): Point {
  const parts = token.split(",").map(part => part.trim());
  if (parts.length !== 2) throw new Error(`Expected X,Y coordinates, received "${token}".`);
  return { x: scalar(parts[0]), y: scalar(parts[1]) };
}

export function tokenizeCommand(source: string): readonly { value: string; quoted: boolean }[] {
  const tokens: { value: string; quoted: boolean }[] = [];
  const pattern = /"(?:[^"\\\n\r]|\\.)*"|[^\s",]+(?:\s*,\s*[^\s",]+)?/y;
  const whitespace = /\s*/y;
  let position = 0;
  while (position < source.length) {
    whitespace.lastIndex = position;
    whitespace.exec(source);
    position = whitespace.lastIndex;
    if (position === source.length) break;
    pattern.lastIndex = position;
    const match = pattern.exec(source);
    if (!match || (pattern.lastIndex < source.length && !/\s/.test(source[pattern.lastIndex]))) {
      throw new Error("Separate arguments with spaces and use double quotes around text.");
    }
    const raw = match[0];
    const quoted = raw.startsWith('"');
    let value = raw;
    if (quoted) {
      try { value = JSON.parse(raw); }
      catch { throw new Error("Invalid escape in quoted text."); }
    }
    tokens.push({ value, quoted });
    position = pattern.lastIndex;
  }
  return tokens;
}

export const noArgumentCommands: ReadonlySet<string> = new Set(["undo", "redo", "delete", "fit", "finish", "close", "help"]);

export const commandHelp = 'line X,Y X,Y · polyline X,Y X,Y … [close] · circle X,Y radius · arc X,Y radius startDeg endDeg · rectangle X,Y X,Y · text X,Y height degrees "content" · textedit "content" · dimension aligned|horizontal|vertical X,Y X,Y X,Y height · move dX,dY · copy dX,dY · rotate X,Y degrees · scale X,Y factor · delete · fit · undo · redo';
