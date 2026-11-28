import type { Unit } from "./cad.ts";

export const drawingUnitCodes: Readonly<Record<number, Unit>> = { 1: "in", 2: "ft", 4: "mm", 5: "cm", 6: "m" };
export const indexedLayerColors: Readonly<Record<number, string>> = {
  1: "#ff0000", 2: "#ffff00", 3: "#00ff00", 4: "#00ffff",
  5: "#0000ff", 6: "#ff00ff", 7: "#ffffff", 8: "#808080", 9: "#c0c0c0",
};

export function usesDxfTextCodes(content: string): boolean {
  return /%%|\\U\+|\^/i.test(content);
}

