import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const executablePath=process.env.CAD_CHROME_PATH||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try {
 const ctx=await browser.newContext();const p=await ctx.newPage();await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 await p.locator('#command-input').fill('line 0,0 100,0');await p.locator('#command-input').press('Enter');
 const source=await readFile('acceptance/fixtures/ezdxf-text.dxf','utf8');
 const legacy=Buffer.from(source,'latin1');
 await p.locator('#file-input').setInputFiles({name:'legacy.dxf',mimeType:'application/dxf',buffer:legacy});
 await p.getByText(/valid UTF-8|UTF-8|encoding/i).first().waitFor();
 assert.match(await p.locator('body').innerText(),/1 entity/);
 assert.equal(await p.locator('#undo').isEnabled(),true);
 await p.locator('#undo').click();assert.match(await p.locator('body').innerText(),/0 entities/);
 const ascii=await readFile('acceptance/fixtures/known-geometry.dxf');
 p.on('dialog',async d=>d.accept());
 await p.locator('#file-input').setInputFiles({name:'ascii.dxf',mimeType:'application/dxf',buffer:ascii});
 await p.getByText(/DXF import/).first().waitFor();assert.match(await p.locator('body').innerText(),/3 entities/);
 console.log('PASS invalid UTF-8 DXF reports encoding and preserves prior document/history; ASCII DXF working control imports');
 await ctx.close();
} finally {await browser.close();}
