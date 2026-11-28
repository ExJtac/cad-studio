import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();
const cases=[
 {name:'line',command:'line 0,0 3,4',field:'edit-end',valid:'8.123456789123,9',invalid:'0,0',key:'end',value:{x:8.123456789123,y:9}},
 {name:'polyline',command:'polyline 0,0 3,0 3,4',field:'edit-vertices',valid:'0,0\n5,0\n5,4',invalid:'0,0\n0,0',key:'vertices',value:[{point:{x:0,y:0},bulge:0},{point:{x:5,y:0},bulge:0},{point:{x:5,y:4},bulge:0}]},
 {name:'circle',command:'circle 0,0 5',field:'edit-radius',valid:'7.25',invalid:'0',key:'radius',value:7.25},
 {name:'arc',command:'arc 0,0 5 0 90',field:'edit-sweep-angle',valid:'135',invalid:'0',key:'sweepAngle',value:135},
 {name:'text',command:'text 0,0 2 0 "Before"',field:'edit-text-content',valid:'  Ω text  ',invalid:'مرحبا',key:'text',value:'  Ω text  '},
 {name:'dimension',command:'dimension horizontal 0,0 3,4 7,8 2',field:'edit-end',valid:'6,4',invalid:'0,4',key:'end',value:{x:6,y:4}}
];
try {
 for(const t of cases) {
  const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
  const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
  await p.locator('#command-input').fill(t.command);await p.locator('#command-input').press('Enter');await p.locator('#fit').click();
  const box=await p.locator('#drawing').boundingBox();await p.mouse.move(box.x+4,box.y+4);await p.mouse.down();await p.mouse.move(box.x+box.width-4,box.y+box.height-4,{steps:5});await p.mouse.up();
  await p.getByTestId('geometry-editor').waitFor();
  async function save(){await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await p.evaluate(()=>window.testSaved));}
  const original=await save();const input=p.getByTestId(t.field);await input.fill(t.invalid);await p.getByTestId('apply-geometry-edit').click();
  assert.equal(await p.locator('#status').getAttribute('data-error'),'true',`${t.name} invalid`);
  assert.equal(await input.inputValue(),t.invalid);assert.deepEqual((await save()).entities,original.entities);
  await input.fill(t.valid);await p.getByTestId('apply-geometry-edit').click();
  const changed=await save();assert.deepEqual(changed.entities[0][t.key],t.value);const id=changed.entities[0].id;
  await p.locator('#undo').click();const before=await save();assert.equal(before.entities[0].id,id);assert.notDeepEqual(before.entities[0][t.key],t.value);
  await p.locator('#redo').click();const redone=await save();assert.deepEqual(redone.entities,changed.entities);
  if(t.name==='line') {
   await p.locator('#undo').click();assert.equal(await p.getByTestId('edit-end').inputValue(),'3, 4');
   await p.getByTestId('apply-geometry-edit').click();assert.equal(await p.locator('#redo').isEnabled(),true);
   await p.locator('#redo').click();assert.equal(await p.getByTestId('edit-end').inputValue(),'8.123456789123, 9');
   await p.screenshot({path:'verification/m5-properties.png',fullPage:true});
  }
  console.log(`PASS ${t.name} actual region selection, invalid/valid Apply, undo/redo and saved facts`);await ctx.close();
 }
} finally {await browser.close();}
