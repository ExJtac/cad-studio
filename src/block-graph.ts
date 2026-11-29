import { dimensionLabelGlyphBudget } from "./dimensions.ts";
import type { BlockDefinition, CadDocument, PrimitiveEntity } from "./cad.ts";
import { vectorPathCommandCost } from "./ink-geometry.ts";
import { polylineWidthComplexity } from "./polyline-width.ts";
import { glyphPathCost, layoutText } from "./typography.ts";

export const maximumExpansionCost = 64 * 1024 * 1024;
const leafCost = 8192;
const occurrenceCost = 2048;
const saturation = maximumExpansionCost + 1;
const cappedAdd = (left: number, right: number) => Math.min(saturation, left + right);

let dimensionGlyphBound: number | undefined;
function dimensionCost(): number {
  return dimensionGlyphBound ??= dimensionLabelGlyphBudget();
}

function primitiveCost(item: PrimitiveEntity): number {
  if (item.kind === "polyline") {
    const { contourCount, contourPoints, centerlinePieces } = polylineWidthComplexity(item);
    const widthPathCost = contourCount * vectorPathCommandCost(0) + contourPoints * vectorPathCommandCost(2);
    // The filled compound path is the leaf's primary primitive. Any
    // separate zero-width edge also has a rendered node and a hit target.
    return cappedAdd(leafCost, 768 * item.vertices.length + widthPathCost + leafCost * centerlinePieces);
  }
  if (item.kind === "text") return cappedAdd(leafCost, glyphPathCost(layoutText(item).paths));
  if (item.kind === "dimension") return cappedAdd(leafCost, dimensionCost());
  return leafCost;
}

type Graph = Readonly<{
  definitions: ReadonlyMap<string, BlockDefinition>;
  parents: ReadonlyMap<string, ReadonlySet<string>>;
  cost: ReadonlyMap<string, number>;
}>;

const graphs = new WeakMap<CadDocument, Graph>();

function relations(blocks: readonly BlockDefinition[], validateReference?: (block: BlockDefinition, memberId: string, reference: string) => void) {
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  for (const block of blocks) {
    const references = new Set<string>();
    for (const member of block.entities) {
      if (member.kind !== "insert") continue;
      validateReference?.(block, member.id, member.blockId);
      references.add(member.blockId);
      let users = parents.get(member.blockId);
      if (!users) parents.set(member.blockId, users = new Set());
      users.add(block.id);
    }
    children.set(block.id, references);
  }
  return { parents, children };
}

function buildGraph(document: CadDocument): Graph {
  const definitions = new Map(document.blocks.map(block => [block.id, block]));
  const { parents, children } = relations(document.blocks, (block, memberId, reference) => {
    if (!definitions.has(reference)) {
      throw new Error(`Block "${block.name}" member "${memberId}" refers to a missing definition "${reference}".`);
    }
  });
  const pending = new Map([...children].map(([id, refs]) => [id, refs.size]));
  const ready = [...pending].filter(([, count]) => count === 0).map(([id]) => id);
  const order: string[] = [];
  for (let index = 0; index < ready.length; index++) {
    const id = ready[index];
    order.push(id);
    for (const parent of parents.get(id) ?? []) {
      const count = pending.get(parent)! - 1;
      pending.set(parent, count);
      if (count === 0) ready.push(parent);
    }
  }
  if (order.length !== definitions.size) {
    const path: string[] = [];
    const seen = new Map<string, number>();
    let id = [...pending].find(([, count]) => count > 0)![0];
    while (!seen.has(id)) {
      seen.set(id, path.length);
      path.push(id);
      id = [...children.get(id)!].find(child => pending.get(child)! > 0)!;
    }
    const cycle = [...path.slice(seen.get(id)!), id].map(item => definitions.get(item)!.name);
    throw new Error(`Block reference cycle: ${cycle.join(" → ")}. Remove one nested reference.`);
  }
  const cost = new Map<string, number>();
  for (const id of order) {
    let total = occurrenceCost;
    for (const member of definitions.get(id)!.entities) {
      total = cappedAdd(total, member.kind === "insert" ? cost.get(member.blockId)! : primitiveCost(member));
      if (total === saturation) break;
    }
    cost.set(id, total);
  }
  return { definitions, parents, cost };
}

function blockGraph(document: CadDocument): Graph {
  return graphs.get(document) ?? buildGraph(document);
}

export function validateBlockGraph(document: CadDocument): void {
  const graph = blockGraph(document);
  let total = 0;
  for (const item of document.entities) {
    if (item.kind !== "insert") continue;
    const cost = graph.cost.get(item.blockId);
    if (cost === undefined) throw new Error(`Block instance "${item.id}" refers to a missing definition "${item.blockId}".`);
    total = cappedAdd(total, cost);
  }
  if (total > maximumExpansionCost) {
    throw new Error(`Block expansion costs at least ${total} weighted bytes. The limit is ${maximumExpansionCost}. Remove instances or simplify their definitions.`);
  }
  graphs.set(document, graph);
}

export function blockDefinitionById(document: CadDocument, id: string): BlockDefinition | undefined {
  return blockGraph(document).definitions.get(id);
}

export function affectedBlockIds(document: CadDocument, blockId: string): ReadonlySet<string> {
  const { parents } = blockGraph(document);
  const affected = new Set([blockId]);
  const pending = [blockId];
  for (let index = 0; index < pending.length; index++) {
    for (const parent of parents.get(pending[index]) ?? []) {
      if (affected.has(parent)) continue;
      affected.add(parent);
      pending.push(parent);
    }
  }
  return affected;
}

export function propagateBlockOmissions(definitions: readonly BlockDefinition[], initial: ReadonlyMap<string, readonly string[]>) {
  const names = new Map(definitions.map(block => [block.id, block.name]));
  const { parents } = relations(definitions);
  const reasons = new Map(initial);
  const pending = [...reasons.keys()];
  for (let index = 0; index < pending.length; index++) {
    const child = pending[index];
    for (const parent of parents.get(child) ?? []) {
      if (reasons.has(parent)) continue;
      reasons.set(parent, [`a nested reference to omitted block "${names.get(child) ?? child}"`]);
      pending.push(parent);
    }
  }
  return reasons;
}
