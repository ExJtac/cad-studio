import assert from "node:assert/strict";
import { test } from "node:test";
import { angleComponents } from "../src/angles.ts";
import { polylineSegments } from "../src/polyline.ts";
import { rectangleConstruction, rectanglePlacementQuadrant } from "../src/rectangle.ts";

test("rounded area construction works when only the gross rectangle area exceeds binary64", () => {
  const area = 1.65e308;
  const radius = 7e153;
  const length = 1.45e154;
  const result = rectangleConstruction({ x: 0, y: 0 }, { kind: "area", area, knownSide: "length", size: length }, {
    corner: { kind: "fillet", radius },
  });

  assert.equal(result.length * result.width, Infinity);
  assert.ok(result.area !== undefined);
  assert.ok(Math.abs(result.area / area - 1) < 1e-14);
  const arcs = polylineSegments(result.polyline).filter(segment => segment.kind === "arc");
  assert.equal(arcs.length, 4);
  for (const segment of arcs) assert.ok(Math.abs(segment.arc.radius / radius - 1) < 1e-14);
});

test("a rounded rotated-axis pick is ambiguous without hiding genuine off-axis picks", () => {
  const angle = 17;
  const axis = angleComponents(angle);
  const start = { x: 1e6, y: 3e6 };
  const pick = { x: start.x + 10 * axis.x, y: start.y + 10 * axis.y };

  assert.throws(() => rectanglePlacementQuadrant(start, pick, angle), /pick away from.*axes/i);
  assert.equal(rectanglePlacementQuadrant(start, { ...pick, y: pick.y + 1e-7 }, angle), "++");
  assert.equal(rectanglePlacementQuadrant(start, { ...pick, y: pick.y - 1e-7 }, angle), "+-");
  assert.equal(rectanglePlacementQuadrant({ x: 0, y: 0 }, { x: 10, y: Number.MIN_VALUE }), "++");
});
