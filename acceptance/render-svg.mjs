import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const executablePath=process.env.CAD_CHROME_PATH || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try {const c=await browser.newContext({deviceScaleFactor:254/96});const p=await c.newPage();for(const name of ['short','major','quadrant']) {await p.goto(pathToFileURL(resolve(`verification/arc-${name}.svg`)).href);await p.locator('svg').screenshot({path:`verification/arc-${name}-svg.png`});}} finally {await browser.close();}
