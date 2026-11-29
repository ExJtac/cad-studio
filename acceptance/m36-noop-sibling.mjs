import {launchBrowser} from './browser-launch.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const browser=await launchBrowser();
try{
 const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(String(error)));page.setDefaultTimeout(8000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
 await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:readFileSync('verification/m30-browser-seed.cadstudio')});await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await page.locator('#fit').click();
 const box=await page.getByTestId('entity-reference').locator('.geometry').boundingBox();assert.ok(box);await page.mouse.click(box.x+box.width/2,box.y);
 await page.getByTestId('tool-arc').click();await page.getByTestId('arc-mode').selectOption('angle');
 const coordinate=async v=>{await page.locator('#coordinate-input').fill(v);await page.locator('#coordinate-input').press('Enter');};
 await coordinate('0,0');await coordinate('6,0');assert.equal(await page.getByTestId('arc-pick-marker').count(),2);
 await page.locator('#command-input').fill('move 0,0');await page.locator('#command-input').press('Enter');
 assert.match(await page.locator('#status').innerText(),/already|unchanged/i);assert.equal(await page.getByTestId('arc-pick-marker').count(),2,'no-op move must preserve numeric arc draft');
 await page.locator('#command-input').fill('mirror 0,0 10,0 erase');await page.locator('#command-input').press('Enter');
 assert.match(await page.locator('#status').innerText(),/already|unchanged/i);assert.equal(await page.getByTestId('arc-pick-marker').count(),2,'no-op mirror must preserve numeric arc draft');
 assert.deepEqual(errors,[]);console.log('PASS no-op selection Move/Mirror preserve M35 numeric arc draft without page errors');
}finally{await browser.close();}
