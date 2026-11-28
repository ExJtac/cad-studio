import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';const browser=await launchBrowser();try{
 const p=await browser.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');await p.locator('#command-input').fill('line 0,0 10,0');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();await p.getByTestId('tool-break').click();await p.waitForTimeout(150);
 async function pos(t){const q=(await p.locator('[data-kind="line"] .geometry').getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const b=await p.locator('#drawing').boundingBox();return [b.x+q[0][0]+(q[1][0]-q[0][0])*t,b.y+q[0][1]+(q[1][1]-q[0][1])*t];}
 await p.mouse.click(...await pos(.3));await p.getByTestId('break-first-marker').waitFor();await p.locator('#drawing-name').fill('Renamed');await p.locator('#drawing-name').press('Tab');assert.equal(await p.getByTestId('break-first-marker').count(),0);
 await p.mouse.click(...await pos(.5));await p.getByTestId('break-first-marker').waitFor();assert.equal(await p.locator('#status').getAttribute('data-error'),'false');
 await p.locator('#drawing-name').fill('Renamed');await p.locator('#drawing-name').press('Tab');assert.equal(await p.getByTestId('break-first-marker').count(),1);
 await p.locator('#drawing-name').fill('');await p.locator('#drawing-name').press('Tab');assert.equal(await p.locator('#status').getAttribute('data-error'),'true');assert.equal(await p.getByTestId('break-first-marker').count(),1);
 console.log('PASS successful rename clears draft, next click starts fresh; no-op/failed rename retain marker');await p.close();
}finally{await browser.close();}
