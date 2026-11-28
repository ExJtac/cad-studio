import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
 const p=await browser.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 await p.getByTestId('tool-line').click();const input=p.locator('#coordinate-input');
 async function point(s){await input.fill(s);await input.press('Enter');}
 await point('0,0');for(let i=0;i<101;i++) await point('@1,0');
 for(let i=0;i<100;i++) await point('u');
 await point('u');const status=await p.locator('#status').innerText();
 assert.match(status,/history|undo/i);assert.doesNotMatch(status,/outside this line sequence/i);
 console.log(`PASS capped history reports truthful exhaustion: ${status}`);
} finally {await browser.close();}
