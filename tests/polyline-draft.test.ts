import assert from "node:assert/strict";
import { test } from "node:test";
import { coordinateStep, lattice } from "../src/analytic.ts";
import { tangentLineFromSegment } from "../src/path-continuation.ts";
import { polylineArcByTangent } from "../src/polyline-draft.ts";
import { polylineArcFromBulge, polylineTerminalCardinalUncertainty } from "../src/polyline.ts";

test("exact bulge rounding cells distinguish cardinal tangent length from adjacent bulges", () => {
  const left = { x: 10, y: 10 };
  const quarter = polylineArcByTangent(left, { x: 15, y: 15 }, { x: lattice(1), y: 0n }).bulge;
  const ulp = coordinateStep(quarter);
  for (const sign of [1, -1]) {
    const right = { x: 15, y: 10 + 5 * sign };
    for (const [start, end, direction] of [[left, right, sign], [right, left, -sign]] as const) {
      const segment = polylineArcFromBulge(start, end, sign * quarter);
      assert.deepEqual(tangentLineFromSegment(segment, 4).end, { x: end.x, y: end.y + direction * 4 });
      for (const neighbor of [quarter - ulp, quarter + ulp]) {
        const other = polylineArcFromBulge(start, end, sign * neighbor);
        assert.equal(polylineTerminalCardinalUncertainty(other), undefined);
        assert.throws(() => tangentLineFromSegment(other, 4), /precision/);
      }
    }
  }
});
