import {chromium,firefox,webkit} from 'playwright';
export async function launchBrowser() {
 const name=process.env.CAD_BROWSER||'chromium';const engine={chromium,firefox,webkit}[name];
 if(!engine) throw new Error(`Unknown CAD_BROWSER: ${name}`);
 const executablePath=process.env.CAD_BROWSER_PATH || (name==='chromium' ? process.env.CAD_CHROME_PATH || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined) : undefined);
 return engine.launch({headless:true,...(executablePath?{executablePath}:{})});
}
