import { readFileSync } from 'node:fs';

export function fontAssets() {
  return ['latin', 'latin-ext', 'greek', 'greek-ext', 'cyrillic', 'cyrillic-ext'].map(subset => (
    readFileSync(new URL(import.meta.resolve(`@fontsource/noto-sans/files/noto-sans-${subset}-400-normal.woff`)))
  ));
}
