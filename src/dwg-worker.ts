import pins from "../verification/research/libredwg-runtime.json" with { type: "json" };
import { drawingFileLimit } from "./dwg-report.ts";
import { reconcileDwg, type DwgApi } from "./dwg-reader.ts";
import type { CadDocument } from "./cad.ts";

export type DwgWorkerRequest = Readonly<{ fileName: string; bytes: ArrayBuffer; decoderBase: string }>;
export type DwgWorkerResult = Readonly<{kind: "candidate"; drawing: CadDocument}> |
  Readonly<{kind:"failure"; message:string; readStatus?: number}>;
const decoder = "@mlightcad/libredwg-web 0.9.5 · CAD Studio source rebuild";
const decoderSha256 = pins.patchedOutputs["libredwg-web.wasm"];
const fixtureName = "import.dwg";
type Runtime = DwgApi & {
  FS: {writeFile(name: string, bytes: Uint8Array): void; unlink(name: string): void};
  dwg_read_file(name: string): {data: number; error: number};
  dwg_free(ptr: number): void;
};

const digest = async (bytes: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
  byte => byte.toString(16).padStart(2, "0")).join("");

async function read(request: DwgWorkerRequest): Promise<DwgWorkerResult> {
  let raw: {data:number; error:number} | undefined;
  let api: Runtime | undefined;
  let wrote = false;
  try {
    const {fileName, bytes, decoderBase} = request;
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > drawingFileLimit || !fileName) throw new Error("Invalid DWG source or input exceeds 32 MiB.");
    const dwgVersion = new TextDecoder("ascii").decode(bytes.slice(0,6));
    if (!/^AC10(15|18|21|24|27|32)$/.test(dwgVersion)) throw new Error("This importer supports DWG signatures AC1015 through AC1032.");
    const base = new URL(decoderBase);
    const moduleUrl = new URL("lib/index.js",base).href;
    const wasmUrl = new URL("wasm/libredwg-web.wasm",base).href;
    const { LibreDwg, createModule, Dwg_Object_Supertype } = await import(/* @vite-ignore */ moduleUrl);
    const asset = await fetch(wasmUrl);
    if (!asset.ok) throw new Error("The pinned DWG decoder asset is unavailable.");
    const compiled = await asset.arrayBuffer();
    if (await digest(compiled) !== decoderSha256) throw new Error("The DWG decoder asset failed its SHA-256 check.");
    const wasm = await createModule({wasmBinary: compiled});
    api = LibreDwg.createByWasmInstance(wasm) as Runtime;
    const sha256 = await digest(bytes);
    api.FS.writeFile(fixtureName,new Uint8Array(bytes));
    wrote = true;
    raw = api.dwg_read_file(fixtureName);
    if (!raw.data || (raw.error !== 0 && raw.error !== 4)) {
      throw new Error(raw.error & 8192
        ? `DWG exceeded the decoder’s ${pins.memory.maximumMiB} MiB linear-memory ceiling. Export a smaller drawing or subset.`
        : `DWG decoder could not read this file (status ${raw.error}).`);
    }
    const drawing = reconcileDwg(api, raw.data, Dwg_Object_Supertype.DWG_SUPERTYPE_ENTITY, {
      sourceName:fileName, sourceBytes:bytes.byteLength, sha256, dwgVersion, decoder, decoderSha256, readStatus:raw.error,
    });
    return {kind:"candidate",drawing};
  } catch (error) {
    return {kind:"failure",message:error instanceof Error ? error.message : String(error),readStatus:raw?.error};
  } finally {
    if (api && wrote) {
      if (raw?.error === 0 && raw.data) api.dwg_free(raw.data);
      api.FS.unlink(fixtureName);
    }
  }
}

const channel = self as unknown as {
  addEventListener(type: "message", listener: (event: MessageEvent<DwgWorkerRequest>) => void, options: {once:boolean}): void;
  postMessage(value: DwgWorkerResult): void;
};
channel.addEventListener("message", event => {
  read(event.data).then(value => channel.postMessage(value)).catch(error => channel.postMessage({
    kind:"failure",message:error instanceof Error ? error.message : "DWG worker cleanup failed.",
  }));
},{once:true});
