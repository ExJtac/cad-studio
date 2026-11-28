import assert from "node:assert/strict";
import test from "node:test";
import { projectedEntities } from "../src/blocks.ts";
import { History, parseDocument, serializeDocument } from "../src/cad.ts";
import { reconcileDwg, type DwgApi } from "../src/dwg-reader.ts";

const p = (x: number, y: number, z = 0) => ({x,y,z});
const header = {sourceName:" Original.dwg ",sourceBytes:70,sha256:"1".repeat(64),dwgVersion:"AC1021",
  decoder:"Synthetic raw controls",decoderSha256:"2".repeat(64),readStatus:0 as const};
function decoder(thickness = 0): DwgApi {
  const types = ["","BLOCK_HEADER","BLOCK_HEADER","LAYER","INSERT","LINE"];
  const values: Record<number, Record<string, unknown>> = {
    1:{name:"*Model_Space"},
    2:{name:"Symbol",base_pt:p(1,2),blkisxref:0,xrefoverlaid:0,anonymous:0},
    3:{name:"0",color:{index:7},off:0,frozen:0,locked:0,plotflag:1,linewt:29},
    4:{extrusion:p(0,0,1),block_header:2,has_attribs:0,scale:p(-2,2,2),ins_pt:p(10,8),rotation:0},
    5:{extrusion:p(0,0,1),start:p(2,2),end:p(5,4),thickness},
  };
  const owner = (ptr: number) => ptr === 4 ? 1 : ptr === 5 ? 2 : 0;
  return {
    dwg_get_num_objects:() => 5, dwg_get_object:(_,index) => index+1,
    dwg_object_get_dxfname:ptr => types[ptr], dwg_object_get_supertype:ptr => ptr > 3 ? 0 : 1,
    dwg_obj_get_handle_value:BigInt, dwg_object_to_entity:ptr => ptr, dwg_object_to_entity_tio:ptr => ptr,
    dwg_object_to_object_tio:ptr => ptr, dwg_object_entity_get_ownerhandle:owner,
    dwg_ref_get_handle_absolute_ref:BigInt, dwg_ref_get_object_name:() => "Continuous",
    dwg_entity_owner:owner, dwg_obj_generic_to_object:ptr => ptr,
    dwg_dynapi_entity_data:(ptr,name) => values[ptr][name],
    dwg_dynapi_common_data:(_,name) => name === "layer" ? 3 : undefined,
    dwg_dynapi_header_data:(_,name) => ({INSUNITS:4,CLAYER:3,MIRRTEXT:1})[name as "CLAYER"],
    dwg_entity_block_header_get_block:ptr => ({name:values[ptr].name}),
    dwg_entity_text_get_style_name:() => "Standard",
    dwg_ptr_to_point2d_array:() => [], dwg_ptr_to_double_array:() => [],
    dwg_object_entity_get_invisible:() => 0, dwg_object_entity_get_line_weight:() => 29,
    dwg_object_entity_get_ltype_scale:() => 1, dwg_object_entity_get_color_object:() => ({index:256}),
  };
}

test("scoped DWG import retains signed INSERT geometry and historical evidence after edits", () => {
  const drawing = reconcileDwg(decoder(),1,0,header);
  assert.equal(drawing.dwgImport?.sourceName,header.sourceName);
  assert.equal(drawing.dwgImport?.rows.length,5);
  assert.equal(drawing.entities[0].kind,"insert");
  assert.equal(drawing.entities[0].handedness,-1);
  const line = projectedEntities(drawing)[0].members[0].entity;
  assert.equal(line.kind,"line");
  assert.deepEqual(line.start,{x:8,y:8});
  assert.deepEqual(line.end,{x:2,y:12});
  const updated = new History(drawing);
  updated.execute({type:"delete",ids:[drawing.entities[0].id]});
  assert.strictEqual(updated.document.dwgImport,drawing.dwgImport);
  assert.deepEqual(parseDocument(serializeDocument(updated.document)).dwgImport,drawing.dwgImport);
});

test("unsupported DWG member omits the entire block and its model reference", () => {
  const drawing = reconcileDwg(decoder(2.5),1,0,header);
  assert.equal(drawing.entities.length,0);
  assert.equal(drawing.blocks.length,0);
  const rows = drawing.dwgImport!.rows;
  assert.deepEqual(rows[4].reasons,["Nonzero entity thickness."]);
  assert.equal(rows[4].outcome,"omitted");
  assert.equal(rows[1].outcome,"omitted");
  assert.match(rows[3].reasons[0],/Dependent block omitted/);
});
