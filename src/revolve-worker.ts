import { OcctKernel } from "occt-wasm";
import createModule from "occt-wasm/dist/occt-wasm.js";
import kernelUrl from "occt-wasm/dist/occt-wasm.wasm?url";
import type { Point, Shape } from "./cad.ts";
import { revolveSolid, type RevolvedSolid } from "./revolve-kernel.ts";
import { planRevolve, RevolveError } from "./revolve.ts";

export type RevolveWorkerRequest = Readonly<{
  id: number; shape: Shape; axisStart: Point; axisEnd: Point; angleDegrees: number;
}>;
export type RevolveWorkerReply =
  | Readonly<{ id: number; solid: RevolvedSolid }>
  | Readonly<{ id: number; failure: Readonly<{ input: boolean; fatal: boolean; message: string }> }>;

/** SHA-256 of dist/occt-wasm.wasm in the pinned occt-wasm 5.18.6 package. */
const kernelSha256 = "a6f73558d9e7b860a344f1e9129e0473bcfc63f4c9ab9cf355d30522c3919519";

async function loadKernel() {
  const asset = await fetch(kernelUrl);
  if (!asset.ok) throw new Error("The pinned solid kernel asset is unavailable.");
  const bytes = await asset.arrayBuffer();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  if (digest !== kernelSha256) throw new Error("The solid kernel asset failed its SHA-256 check.");
  return OcctKernel.init({ createModule, wasm: bytes });
}

let kernel: Promise<OcctKernel> | undefined;
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<RevolveWorkerRequest>) => void) | null;
  postMessage(reply: RevolveWorkerReply, transfer?: Transferable[]): void;
};

scope.onmessage = async ({ data }) => {
  const { id } = data;
  try {
    const plan = planRevolve(data.shape, data.axisStart, data.axisEnd, data.angleDegrees);
    kernel ??= loadKernel().catch(error => {
      kernel = undefined;
      throw error;
    });
    const solid = revolveSolid(await kernel, plan);
    scope.postMessage({ id, solid }, [
      solid.positions.buffer, solid.normals.buffer, solid.indices.buffer, solid.edgePoints.buffer, solid.edgeGroups.buffer,
    ]);
  } catch (error) {
    scope.postMessage({ id, failure: {
      input: error instanceof RevolveError,
      // A trapped WebAssembly instance cannot be trusted with another request.
      fatal: error instanceof WebAssembly.RuntimeError,
      message: error instanceof Error ? error.message : String(error),
    } });
  }
};
