import { launchBrowser } from './browser-launch.mjs';
import { performance } from 'node:perf_hooks';
import assert from 'node:assert/strict';
const started=performance.now(),cpu=process.cpuUsage();
const elapsed=()=>Math.round(performance.now()-started);
const bounded=async(label,task)=>{
  console.log(`START ${label} ${elapsed()}ms`);
  let timer;
  try {const result=await Promise.race([task(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${label} exceeded 5000ms`)),5000);})]);console.log(`PASS ${label} ${elapsed()}ms`);return result;}
  finally{clearTimeout(timer);}
};
const browser=await bounded('launch',()=>launchBrowser());
try{
 const page=await browser.newPage();page.setDefaultTimeout(4000);
 await bounded('open',()=>page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/'));
 await bounded('create huge line',async()=>{await page.locator('#command-input').fill('line 0,0 1e20<-1e-20');await page.locator('#command-input').press('Enter');});
 await bounded('entity visible to DOM',async()=>{await page.waitForFunction(()=>document.querySelectorAll('[data-kind="line"]').length===1);assert.equal(await page.locator('[data-kind="line"]').count(),1);});
 await bounded('fit',()=>page.locator('#fit').click());
 await bounded('read responsive status',async()=>{const text=await page.locator('#status').innerText();assert.ok(text.length);console.log(`status ${JSON.stringify(text)}`);});
}finally{
 const used=process.cpuUsage(cpu);console.log(`node CPU user=${used.user}µs system=${used.system}µs; browser-family CPU not measured`);
 await bounded('close browser',()=>browser.close());
}
