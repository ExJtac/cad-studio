import { angleComponents } from "./angles.ts";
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

export function isPointToken(token: string): boolean {
  return token.includes(",") || token.includes("<");
}

export function resolvePoint(token: string, previous?: Point): Point {
  const input = token.trim();
  const relative = input.startsWith("@");
  if (relative && !previous) throw new Error("Relative coordinates need a preceding point in this drawing operation.");
  const body = relative ? input.slice(1).trim() : input;
  let delta: Point;
  if (body.includes("<")) {
    const parts = body.split("<").map(part => part.trim());
    if (parts.length !== 2) throw new Error("Use polar coordinates in distance<angle form.");
    const length = scalar(parts[0]);
    const axis = angleComponents(scalar(parts[1]));
    delta = { x: length * axis.x, y: length * axis.y };
  } else {
    delta = parsePoint(body);
  }
  if (!relative || !previous) return delta;
  const point = { x: previous.x + delta.x, y: previous.y + delta.y };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error("Relative coordinates exceed the numeric range.");
  return point;
}

export function resolvePoints(tokens: readonly string[], previous?: Point): readonly Point[] {
  return tokens.map(token => {
    const point = resolvePoint(token, previous);
    previous = point;
    return point;
  });
}

export function parseDisplacement(token: string): Point {
  if (token.startsWith("@") || token.includes("<")) throw new Error("Move and Copy take a Cartesian displacement in dX,dY form.");
  return parsePoint(token);
}

export function tokenizeCommand(source: string): readonly { value: string; quoted: boolean }[] {
  const tokens: { value: string; quoted: boolean }[] = [];
  const pattern = /"(?:[^"\\\n\r]|\\.)*"|(?:@\s*)?[^\s",<@]+(?:\s*[,<]\s*[^\s",<@]+)?/y;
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

export const noArgumentCommands: ReadonlySet<string> = new Set(["undo", "u", "redo", "delete", "explode", "fit", "finish", "close", "close-arc", "help"]);

export const pointHelp = "Points use X,Y or distance<angle. Prefix @ to use the previous point.";
export const mixedPolylineSyntax = "polyline mixed P1|continue [width W0 W1 | halfwidth H0 H1 | line END | length LENGTH | arc tangent END | arc 3p THROUGH END | arc angle DEGREES END | arc direction D E | arc radius SIGNED_R ccw|cw E | arc center C ccw|cw D | arc center-angle C DEGREES | arc center-chord C SIGNED_LENGTH ccw|cw | arc radius-angle POSITIVE_R SIGNED_DEGREES D]… [close|close-arc]";

export const commandHelp = 'line P1 P2 … [close] | line continue [ENDPOINT|LENGTH] · polyline P1 P2 … [close] | polyline continue | ' + mixedPolylineSyntax + ' · circle C R | circle diameter C D | circle 2p P1 P2 | circle 3p P1 P2 P3 | circle ttr ID1 PICK1 ID2 PICK2 R | circle ttt ID1 PICK1 ID2 PICK2 ID3 PICK3 · ellipse C majorEndpoint minorRadius · ellipticalarc C majorEndpoint minorRadius startParamDeg endParamDeg · arc C R START END | arc 3p P1 P2 P3 | arc center C S D [ccw|cw] | arc angle C S INCLUDED | arc chord C S LENGTH | arc radius S E SIGNED_R [ccw|cw] | arc end-angle S E INCLUDED | arc tangent S E DIRECTION_DEG | arc continue [ENDPOINT] · rectangle P1 P2 | rectangle dimensions P1 LENGTH WIDTH | rectangle area P1 AREA length|width KNOWN [rotation DEGREES] [quadrant ++|+-|-+|--] [fillet RADIUS|chamfer DX DY] · text P height degrees "content" · textedit "content" · dimension aligned|horizontal|vertical P1 P2 P3 height · dimradius SOURCE_ID P HEIGHT [SEGMENT] · dimdiameter SOURCE_ID P HEIGHT [SEGMENT] · dimangular V P1 P2 P HEIGHT | dimangular SOURCE_ID P HEIGHT [SEGMENT] | dimangular circle ID FIRST_PICK SECOND P HEIGHT | dimangular lines ID1 ID2 P HEIGHT [SEGMENTS...] · dimbaseline ID first|second SPACING [P] [properties inherit|current] [side auto|positive|negative] · dimcontinue ID first|second [P] [properties inherit|current] · dimjogged SOURCE_ID O P J HEIGHT [SEGMENT] [angle DEG] · dimarc SOURCE_ID P HEIGHT [SEGMENT] [partial T1 T2] [symbol before|above|none] · dimordinate auto|x|y ORIGIN ROTATION FEATURE LEADER HEIGHT · move dX,dY · copy dX,dY · mirror P1 P2 [keep|erase] · mirrtext 0|1 · revolve [ID] P1 P2 [DEGREES] (solid preview, not saved) · rotate P degrees · scale P factor · trim targetId P boundaryId … · extend targetId start|end boundaryId … · offset targetId distance|through P [0|1|2] [erase] [source|current] | offset multiple | offset next P | offset choose ID | offset undo | offset exit · fillet id1 end1 id2 end2 radius [trim|no-trim] · chamfer id1 end1 id2 end2 d1 d2 [trim|no-trim] · pfillet id vertex|all radius [trim|no-trim] · pchamfer id vertex|all d1 d2 [trim|no-trim] · break targetId P1 P2 · breakatpoint targetId P · join sourceId candidateId … | join sourceId close | join multiple · block "name" P [keep|convert] · redefine "name" P · insert "name" P [degrees [scale]] · explode · delete · fit · undo · redo';
