import { readFile } from 'node:fs/promises';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { license: { fileName: 'BUNDLE_LICENSES.md' } },
  plugins: [{
    name: 'cad-studio-distribution-licenses',
    apply: 'build',
    async generateBundle() {
      for (const fileName of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
        const source = await readFile(new URL(fileName, import.meta.url), 'utf8');
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  }],
});
