import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
 for(const zoom of [0,3]) {
  const p=await browser.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
  await p.locator('#command-input').fill('circle 0,0 10');await p.locator('#command-input').press('Enter');
  for(let i=0;i<zoom;i++) await p.locator('#zoom-in').click();
  const shape=p.locator('[data-kind="circle"] .geometry');const [cx,cy,r]=await Promise.all(['cx','cy','r'].map(k=>shape.getAttribute(k))).then(v=>v.map(Number));const b=await p.locator('#drawing').boundingBox();
  async function drag(a,c,opts={}) {await p.mouse.move(b.x+a[0],b.y+a[1]);await p.mouse.down(opts);await p.mouse.move(b.x+c[0],b.y+c[1],{steps:5});await p.mouse.up();}
  await drag([cx+r*.3,cy-r*.15],[cx+r*.1,cy-r*.3]);assert.match(await p.locator('#properties').innerText(),/No selection/);
  await drag([cx+r+6,cy-6],[cx+r-6,cy+6]);assert.match(await p.locator('#properties').innerText(),/circle/i);
  await p.mouse.move(b.x+cx-r*0.5,b.y+cy-r*0.5);await p.mouse.down();await p.mouse.move(b.x+cx+r*.5,b.y+cy+r*.5,{steps:3});
  await p.keyboard.press('Escape');await p.mouse.up();assert.match(await p.locator('#properties').innerText(),/circle/i);
  console.log(`PASS actual crossing hole exclusion, rim selection and cancel preserves selection at zoom ${zoom}`);await p.close();
 }
 {
  const p=await browser.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
  async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
  await command('circle 0,0 5');await command('circle 30,0 5');await p.locator('#fit').click();
  const shapes=p.locator('[data-kind="circle"] .geometry');const boxes=await Promise.all([0,1].map(i=>shapes.nth(i).boundingBox()));
  async function windowSelect(box,shift=false) {if(shift)await p.keyboard.down('Shift');await p.mouse.move(box.x-8,box.y-8);await p.mouse.down();await p.mouse.move(box.x+box.width+8,box.y+box.height+8,{steps:5});await p.mouse.up();if(shift)await p.keyboard.up('Shift');}
  await windowSelect(boxes[0]);assert.match(await p.locator('#properties').innerText(),/circle/i);
  await windowSelect(boxes[1],true);assert.match(await p.locator('#properties').innerText(),/2 entities selected/i);
  await windowSelect(boxes[0],true);assert.match(await p.locator('#properties').innerText(),/circle/i);
  const drawing=await p.locator('#drawing').boundingBox();await p.mouse.move(drawing.x+10,drawing.y+10);await p.mouse.down();await p.mouse.move(drawing.x+80,drawing.y+80,{steps:3});
  await p.getByTestId('selection-region').waitFor();await p.mouse.wheel(0,-120);await p.mouse.up();
  assert.equal(await p.getByTestId('selection-region').count(),0);assert.match(await p.locator('#properties').innerText(),/circle/i);
  console.log('PASS Shift-window toggles selection and wheel zoom cancels marquee without replacing selection');await p.close();
 }
} finally {await browser.close();}
