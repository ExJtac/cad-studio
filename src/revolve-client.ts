import type { Point, Shape } from "./cad.ts";
import type { RevolvedSolid } from "./revolve-kernel.ts";
import { RevolveError } from "./revolve.ts";
import type { RevolveWorkerReply, RevolveWorkerRequest } from "./revolve-worker.ts";

export type RevolveService = Readonly<{
  revolve(shape: Shape, axisStart: Point, axisEnd: Point, angleDegrees: number): Promise<RevolvedSolid>;
  /** Stop the kernel worker, reject pending work and free its memory. The next request starts a new one. */
  close(): void;
}>;

type Pending = { resolve(solid: RevolvedSolid): void; reject(error: Error): void };

/** One isolated solid-kernel worker, started on first use and kept for later requests. */
export function createRevolveService(): RevolveService {
  let worker: Worker | undefined;
  let nextId = 0;
  const pending = new Map<number, Pending>();

  function stop(error: Error) {
    worker?.terminate();
    worker = undefined;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  function start() {
    const created = new Worker(new URL("./revolve-worker.ts", import.meta.url), { type: "module" });
    created.onmessage = ({ data }: MessageEvent<RevolveWorkerReply>) => {
      if (created !== worker) return;
      const request = pending.get(data?.id);
      if (!request) return;
      pending.delete(data.id);
      if ("solid" in data) {
        request.resolve(data.solid);
        return;
      }
      const failure = data.failure.input ? new RevolveError(data.failure.message) : new Error(data.failure.message);
      request.reject(failure);
      if (data.failure.fatal) stop(failure);
    };
    created.onerror = () => { if (created === worker) stop(new Error("The solid kernel could not start or stopped unexpectedly.")); };
    created.onmessageerror = () => { if (created === worker) stop(new Error("The solid kernel returned an unreadable result.")); };
    return created;
  }

  return {
    revolve(shape, axisStart, axisEnd, angleDegrees) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        try {
          worker ??= start();
          const request: RevolveWorkerRequest = { id, shape, axisStart, axisEnd, angleDegrees };
          worker.postMessage(request);
        } catch (error) {
          pending.delete(id);
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    close() {
      stop(new DOMException("The solid build was cancelled.", "AbortError"));
    },
  };
}
