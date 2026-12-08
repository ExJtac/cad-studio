import type { Point, Shape } from "./cad.ts";
import { createRevolveService } from "./revolve-client.ts";
import type { RevolvedSolid } from "./revolve-kernel.ts";
import { planRevolve, type RevolvePlan } from "./revolve.ts";
import { createSolidView, type SolidView } from "./solid-view.ts";
import type { ViewName } from "./orbit.ts";

export type RevolveRequest = Readonly<{
  /** Entity ID shown in the dialog heading. */
  sourceId: string;
  shape: Shape;
  axisStart: Point;
  axisEnd: Point;
  angleDegrees: number;
  units: string;
}>;

const element = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const number = (value: number) => String(Number(value.toPrecision(10)));
/** Coordinates smaller than the kernel's rounding noise at this model size are shown as zero. */
const triple = (values: readonly number[], size: number) =>
  values.map(value => number(Math.abs(value) <= 1e-10 * size ? 0 : value)).join(", ");

function facts(solid: RevolvedSolid, plan: RevolvePlan, units: string): readonly (readonly [string, string])[] {
  const { min, max } = solid.bounds;
  const size = Math.max(...min.map(Math.abs), ...max.map(Math.abs));
  const deviation = Math.max(
    Math.abs(solid.volume - plan.expectedVolume) / plan.expectedVolume,
    Math.abs(solid.surfaceArea - plan.expectedSurfaceArea) / plan.expectedSurfaceArea,
  );
  return [
    ["Sweep", `${number(plan.angleDegrees)}°`],
    ["Volume", `${number(solid.volume)} ${units}³`],
    ["Surface area", `${number(solid.surfaceArea)} ${units}²`],
    ["Centre of mass", `${triple(solid.centerOfMass, size)} ${units}`],
    ["Extents", `${triple(max.map((value, axis) => value - min[axis]), size)} ${units}`],
    ["Topology", `${solid.faceCount} faces · ${solid.edgeCount} edges`],
    ["Display mesh", `${solid.triangleCount} triangles`],
    ["Analytic check", `Volume and area match the Pappus centroid theorem; largest relative difference ${deviation.toExponential(1)}.`],
  ];
}

/**
 * The Revolve preview dialog. A request that passes the analytic checks opens the dialog and starts the
 * kernel worker; an invalid request throws before anything is shown. The solid is display-only: it is
 * not added to the drawing.
 */
export function createRevolveDialog() {
  const dialog = element<HTMLDialogElement>("solid-dialog");
  const canvas = element<HTMLCanvasElement>("solid-canvas");
  const status = element("solid-status");
  const source = element("solid-source");
  const list = element("solid-facts");
  const controls = element("solid-controls");
  const edges = element<HTMLInputElement>("solid-edges");
  const service = createRevolveService();
  let view: SolidView | undefined;
  let viewTried = false;
  let serial = 0;
  let building = false;

  function report(text: string, state: "building" | "ready" | "failed") {
    status.textContent = text;
    dialog.dataset.state = state;
    controls.hidden = state !== "ready" || !view;
    canvas.hidden = state === "failed" || !view;
  }

  function show(solid: RevolvedSolid, plan: RevolvePlan, units: string) {
    list.replaceChildren(...facts(solid, plan, units).flatMap(([label, value]) => {
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = value;
      return [term, detail];
    }));
    dialog.dataset.volume = String(solid.volume);
    dialog.dataset.surfaceArea = String(solid.surfaceArea);
    if (view) {
      view.setEdges(edges.checked);
      view.show({ ...solid, axis: [plan.direction.x, plan.direction.y, 0] });
      report("Solid built by the OpenCascade kernel. Drag to orbit, Shift-drag or right-drag to pan, scroll to zoom.", "ready");
    } else {
      report("Solid built by the OpenCascade kernel. This browser has no WebGL2, so only the measurements are shown.", "ready");
    }
  }

  for (const button of controls.querySelectorAll<HTMLButtonElement>("button[data-view]")) {
    button.addEventListener("click", () => {
      const name = button.dataset.view!;
      if (name === "fit") view?.fit();
      else view?.setView(name as ViewName);
    });
  }
  edges.addEventListener("change", () => view?.setEdges(edges.checked));
  dialog.addEventListener("close", () => {
    serial++;
    // Stopping the worker is the only way to interrupt a kernel call in progress.
    if (building) service.close();
    building = false;
    view?.clear();
    list.replaceChildren();
    delete dialog.dataset.volume;
    delete dialog.dataset.surfaceArea;
  });

  return {
    open({ sourceId, shape, axisStart, axisEnd, angleDegrees, units }: RevolveRequest) {
      const plan = planRevolve(shape, axisStart, axisEnd, angleDegrees);
      if (dialog.open) dialog.close();
      const request = ++serial;
      source.textContent = `Profile ${sourceId} · ${shape.kind === "circle" ? "circle" : "closed polyline"}`;
      dialog.showModal();
      if (!viewTried) {
        viewTried = true;
        try { view = createSolidView(canvas); }
        catch { view = undefined; }
      }
      building = true;
      report("Building the solid…", "building");
      service.revolve(shape, axisStart, axisEnd, angleDegrees).then(solid => {
        if (request !== serial) return;
        building = false;
        show(solid, plan, units);
      }, (error: unknown) => {
        if (request !== serial) return;
        building = false;
        report(error instanceof Error ? error.message : String(error), "failed");
      });
    },
  };
}
