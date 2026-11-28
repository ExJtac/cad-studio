import type { CadDocument } from "./cad.ts";
import type { DwgWorkerRequest, DwgWorkerResult } from "./dwg-worker.ts";

export function readDwgFile(fileName: string, bytes: ArrayBuffer, signal: AbortSignal): Promise<CadDocument> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./dwg-worker.ts", import.meta.url), { type: "module" });
    const clean = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => { clean(); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = (event: MessageEvent<DwgWorkerResult>) => {
      clean();
      if (event.data?.kind === "candidate") resolve(event.data.drawing);
      else if (event.data?.kind === "failure") reject(new Error(event.data.message));
      else reject(new Error("DWG decoder returned an invalid result."));
    };
    worker.onerror = () => { clean(); reject(new Error("DWG decoder could not start or stopped unexpectedly.")); };
    worker.onmessageerror = () => { clean(); reject(new Error("DWG decoder returned an unreadable result.")); };
    const request: DwgWorkerRequest = { fileName, bytes, decoderBase: new URL("./dwg-decoder/", location.href).href };
    try { worker.postMessage(request, [bytes]); }
    catch (error) { clean(); reject(error); }
  });
}
