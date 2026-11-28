import latin from "@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff?inline";
import latinExtended from "@fontsource/noto-sans/files/noto-sans-latin-ext-400-normal.woff?inline";
import greek from "@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff?inline";
import greekExtended from "@fontsource/noto-sans/files/noto-sans-greek-ext-400-normal.woff?inline";
import cyrillic from "@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?inline";
import cyrillicExtended from "@fontsource/noto-sans/files/noto-sans-cyrillic-ext-400-normal.woff?inline";

export function fontAssets(): Uint8Array[] {
  return [latin, latinExtended, greek, greekExtended, cyrillic, cyrillicExtended].map(source => {
    const bytes = atob(source.slice(source.indexOf(",") + 1));
    return Uint8Array.from(bytes, value => value.charCodeAt(0));
  });
}
