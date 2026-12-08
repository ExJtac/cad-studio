import { dwgLibraryDigest, sha256 } from './scripts/dwg-asset-hash.mjs';
import { readFile } from 'node:fs/promises';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { license: { fileName: 'BUNDLE_LICENSES.md' } },
  plugins: [{
    name: 'cad-studio-distribution-licenses',
    apply: 'build',
    async buildStart() {
      const assets = new URL('public/dwg-decoder/', import.meta.url);
      try {
        const manifest = JSON.parse(await readFile(new URL('distribution.json', assets), 'utf8'));
        const pins = JSON.parse(await readFile(new URL('verification/research/libredwg-runtime.json', import.meta.url), 'utf8'));
        const entries = [
          ['wasm/libredwg-web.wasm', pins.patchedOutputs['libredwg-web.wasm']],
          ['wasm/libredwg-web.js', pins.patchedOutputs['libredwg-web.js']],
          ['wasm/libredwg-web.d.ts', pins.patchedOutputs['libredwg-web.d.ts']],
          ['source/' + pins.bindingPatch, pins.bindingPatchSha256],
          ['licenses/LIBREDWG-COPYING', '8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903'],
          ['licenses/JSMN-LICENSE', '4675b94a50d2afe811c52785463c854f1156056632cce17cc7133939eac8ed55'],
          ['source/libredwg-web-corresponding-source.tar.gz', manifest.source],
          ['source/emscripten-linked-runtime-source.tar.gz', pins.runtimeSourceSha256],
          ...Object.entries(pins.runtimeLicenses).map(([name,sha]) => ['licenses/' + name,sha]),
        ];
        for (const [path, expected] of entries) {
          const actual = sha256(await readFile(new URL(path,assets)));
          if (expected !== actual) throw new Error(`checksum mismatch for ${path}`);
        }
        if (await dwgLibraryDigest(new URL('lib/',assets)) !== pins.wrapperLibraryTreeSha256) {
          throw new Error('DWG wrapper module tree checksum mismatch');
        }
        for (const name of ['libredwg-rebuild.sh','libredwg-rebuild.json','libredwg-runtime.json']) {
          const packaged = await readFile(new URL('source/'+name,assets));
          const current = await readFile(new URL('verification/research/'+name,import.meta.url));
          if (!packaged.equals(current)) throw new Error(`stale corresponding-source file ${name}`);
        }
      } catch(error) {
        this.error(`DWG distribution assets are missing or unverified. Stage the pinned decoder and corresponding sources with scripts/stage-dwg.mjs. ${error.message}`);
      }
    },
    async generateBundle() {
      for (const fileName of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
        const source = await readFile(new URL(fileName, import.meta.url), 'utf8');
        this.emitFile({ type: 'asset', fileName, source });
      }
      // The build ships the Open CASCADE kernel binary, so it ships that kernel's license texts.
      for (const [fileName, expected] of [
        ['licenses/occt/LICENSE_LGPL_21.txt', 'e237fa56668030e928551ddd60f05df5fe957f75eab874bbd017e085ed722e7c'],
        ['licenses/occt/OCCT_LGPL_EXCEPTION.txt', '04580a884ea6cea294402649ff7b5cbb167d47462d1340a4ed33e550db10a81b'],
      ]) {
        const source = await readFile(new URL(fileName, import.meta.url));
        if (sha256(source) !== expected) this.error(`checksum mismatch for ${fileName}`);
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
  }],
});
