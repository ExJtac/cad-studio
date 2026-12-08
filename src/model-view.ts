import type { CadDocument } from "./cad.ts";
import { createRevolveService, type RevolveService } from "./revolve-client.ts";
import type { RevolvedSolid } from "./revolve-kernel.ts";
import { planRevolve } from "./revolve.ts";
import { mergeSolids, solidKey, visibleSolids } from "./solid-scene.ts";
import { createSolidView, type SolidView } from "./solid-view.ts";
import type { ViewName } from "./orbit.ts";

const element = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const number = (value: number) => String(Number(value.toPrecision(10)));
const count = (value: number) => `${value} ${value === 1 ? "solid" : "solids"}`;
/** Builds kept for solids that are no longer shown, so undo and redo do not wait for the kernel. */
const spareBuilds = 8;

/**
 * The docked 3D view of every stored solid on a visible layer. It stays open while the drawing is
 * edited and follows each change, undo, redo and opened file. While it is open, every shown solid is
 * rebuilt by the kernel as soon as the drawing has it. The view never changes the drawing.
 */
export function createModelView() {
  const workspace = document.querySelector<HTMLElement>(".workspace")!;
  const pane = element("model-view");
  const canvas = element<HTMLCanvasElement>("model-canvas");
  const status = element("model-status");
  const controls = element("model-controls");
  const edges = element<HTMLInputElement>("model-edges");
  const toggle = element<HTMLButtonElement>("model-toggle");
  const built = new Map<string, RevolvedSolid>();
  const failed = new Map<string, string>();
  const pending = new Set<string>();
  let service: RevolveService | undefined;
  let view: SolidView | undefined;
  let viewTried = false;
  let drawing: CadDocument | undefined;
  let session = 0;
  let shown: string | undefined;
  let builds = 0;

  function build(key: string, solid: CadDocument["solids"][number]) {
    const owner = session;
    pending.add(key);
    service ??= createRevolveService();
    service.revolve(solid.profile, solid.axisStart, solid.axisEnd, solid.angleDegrees).then(result => {
      if (owner !== session) return;
      pending.delete(key);
      built.set(key, result);
      pane.dataset.builds = String(++builds);
      refresh();
    }, (error: unknown) => {
      if (owner !== session) return;
      pending.delete(key);
      failed.set(key, error instanceof Error ? error.message : String(error));
      refresh();
    });
  }

  function refresh() {
    if (pane.hidden || !drawing) return;
    const wanted = visibleSolids(drawing);
    const keys = new Map(wanted.map(solid => [solid.id, solidKey(solid)]));
    const wantedKeys = new Set(keys.values());
    for (const key of failed.keys()) if (!wantedKeys.has(key)) failed.delete(key);
    for (const solid of wanted) {
      const key = keys.get(solid.id)!;
      if (!built.has(key) && !failed.has(key) && !pending.has(key)) build(key, solid);
    }
    for (const key of built.keys()) {
      if (built.size <= wantedKeys.size + spareBuilds) break;
      if (!wantedKeys.has(key)) built.delete(key);
    }

    const ready = wanted.filter(solid => built.has(keys.get(solid.id)!));
    const broken = wanted.filter(solid => failed.has(keys.get(solid.id)!));
    const waiting = wanted.length - ready.length - broken.length;
    const problems = broken.map(solid => ` ${solid.id} could not be built: ${failed.get(keys.get(solid.id)!)}`);
    const signature = ready.map(solid => keys.get(solid.id)!).join("\n");
    if (signature !== shown) {
      shown = signature;
      try {
        const scene = mergeSolids(ready.map(solid => ({
          origin: planRevolve(solid.profile, solid.axisStart, solid.axisEnd, solid.angleDegrees).origin,
          solid: built.get(keys.get(solid.id)!)!,
        })));
        if (scene) view?.show(scene.geometry, true);
        else view?.clear();
      } catch (error) {
        view?.clear();
        problems.push(` ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const hiddenCount = drawing.solids.length - wanted.length;
    const hiddenNote = hiddenCount ? ` ${count(hiddenCount)} on hidden layers ${hiddenCount === 1 ? "is" : "are"} not shown.` : "";
    const volume = ready.reduce((sum, solid) => sum + built.get(keys.get(solid.id)!)!.volume, 0);
    pane.dataset.shown = ready.map(solid => solid.id).join(",");
    pane.dataset.volume = String(volume);
    pane.dataset.state = waiting ? "building" : problems.length ? "failed" : ready.length ? "ready" : "empty";
    controls.hidden = !view || !ready.length;
    canvas.hidden = !view;
    if (waiting) {
      status.textContent = `Building ${count(waiting)} of ${wanted.length} in the OpenCascade kernel…${problems.join("")}`;
    } else if (!ready.length) {
      status.textContent = (drawing.solids.length
        ? "No solid is on a visible layer."
        : "No solids in the drawing. Revolve a closed profile, then choose Add to drawing.") + hiddenNote + problems.join("");
    } else {
      status.textContent = `${count(ready.length)} shown · total volume ${number(volume)} ${drawing.units}³.` +
        (view ? "" : " This browser has no WebGL2, so the solids cannot be drawn.") + hiddenNote + problems.join("");
    }
  }

  function close() {
    if (pane.hidden) return;
    session++;
    // Stopping the worker interrupts any build in progress and frees the kernel's memory.
    service?.close();
    service = undefined;
    pending.clear();
    built.clear();
    failed.clear();
    shown = undefined;
    view?.clear();
    pane.hidden = true;
    workspace.classList.remove("with-model-view");
    toggle.setAttribute("aria-pressed", "false");
    for (const name of ["state", "shown", "volume"]) delete pane.dataset[name];
  }

  function open() {
    if (!pane.hidden) return;
    pane.hidden = false;
    workspace.classList.add("with-model-view");
    toggle.setAttribute("aria-pressed", "true");
    if (!viewTried) {
      viewTried = true;
      try { view = createSolidView(canvas); }
      catch { view = undefined; }
      view?.setEdges(edges.checked);
    }
    refresh();
  }

  for (const button of controls.querySelectorAll<HTMLButtonElement>("button[data-view]")) {
    button.addEventListener("click", () => {
      const name = button.dataset.view!;
      if (name === "fit") view?.fit();
      else view?.setView(name as ViewName);
    });
  }
  edges.addEventListener("change", () => view?.setEdges(edges.checked));
  toggle.addEventListener("click", () => { if (pane.hidden) open(); else close(); });
  element("model-close").addEventListener("click", close);

  return {
    /** Follow the drawing. Cheap when the solids, layers and units are the ones already shown. */
    sync(next: CadDocument) {
      const previous = drawing;
      drawing = next;
      if (previous && previous.solids === next.solids && previous.layers === next.layers && previous.units === next.units) return;
      refresh();
    },
  };
}
