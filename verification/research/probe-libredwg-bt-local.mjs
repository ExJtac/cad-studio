// The fixture is pinned by the research manifest. Only the disposable decoded
// object is varied. The input file and fixture bytes are never changed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { reconcileDwg } from "../../src/dwg-reader.ts";

const packageDir = resolve(process.argv[2]);
const source = readFileSync(process.argv[3]);
const { LibreDwg, Dwg_Object_Supertype } = await import(pathToFileURL(resolve(packageDir,"lib/index.js")));
const lib = await LibreDwg.create(resolve(packageDir,"wasm"));
const digest = createHash("sha256").update(source).digest("hex");
const pins = JSON.parse(readFileSync(new URL("libredwg-fixtures.json",import.meta.url),"utf8"));
assert.equal(digest,pins.fixtures.find(row => row.filename === "Line.dwg").sha256);
lib.FS.writeFile("control.dwg",source);
let raw;
try {
  raw = lib.dwg_read_file("control.dwg");
  assert.equal(raw.error,0);
  const header = {sourceName:"Line.dwg",sourceBytes:source.length,sha256:digest,dwgVersion:"AC1021",decoder:"Local BT control",
    decoderSha256:createHash("sha256").update(readFileSync(resolve(packageDir,"wasm/libredwg-web.wasm"))).digest("hex"),readStatus:0};
  const entityType = Dwg_Object_Supertype.DWG_SUPERTYPE_ENTITY;
  const before = reconcileDwg(lib,raw.data,entityType,header);
  assert.equal(before.entities[0].kind,"line");
  const row = before.dwgImport.rows.find(row => row.type === "LINE");
  const tio = lib.dwg_object_to_entity_tio(lib.dwg_get_object(raw.data,row.index));
  assert.equal(lib.dwg_dynapi_entity_data(tio,"thickness"),0);
  const offset = lib.dwg_dynapi_entity_field_offset(tio,"thickness");
  assert.ok(Number.isSafeInteger(offset) && offset >= 0);
  lib.setValue(tio + offset,2.5,"double");
  assert.equal(lib.dwg_dynapi_entity_data(tio,"thickness"),2.5);
  const after = reconcileDwg(lib,raw.data,entityType,header);
  assert.equal(after.entities.length,0);
  assert.ok(after.dwgImport.rows[row.index].reasons.includes("Nonzero entity thickness."));
  console.log("PASS patched binding exposes zero and nonzero BT and the editable adapter refuses nonzero thickness. Nonzero value set in disposable decoded memory.");
} finally {
  if (raw?.error === 0 && raw.data) lib.dwg_free(raw.data);
  lib.FS.unlink("control.dwg");
}
