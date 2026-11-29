import assert from "node:assert/strict";
import { test } from "node:test";
import { continuationFrame, tangentLineFromVector } from "../src/path-continuation.ts";

test("tangent-line realization retains displacement even when the normalized component underflows", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 1e308, y: 1e-100 };
  const { tangent } = continuationFrame({ kind: "line", start, end });

  assert.deepEqual(tangentLineFromVector(start, tangent, 1e308), { kind: "line", start, end });
  assert.throws(() => tangentLineFromVector({ x: 0, y: 1 }, tangent, 1e308), /cannot preserve its length and direction/);
});
