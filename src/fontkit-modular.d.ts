declare module "fontkit/core" {
  type FontResult = import("fontkit").Font | import("fontkit").FontCollection;
  export type Format = {
    new (stream: unknown): FontResult;
    probe(bytes: Uint8Array): boolean;
  };
  export function create(bytes: Uint8Array): FontResult;
  export function registerFormat(format: Format): void;
}

declare module "fontkit/formats/WOFFFont" {
  export const WOFFFont: import("fontkit/core").Format;
}
