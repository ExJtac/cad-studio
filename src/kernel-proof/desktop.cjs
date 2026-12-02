const { readFile } = require('node:fs/promises');
const { extname, join } = require('node:path');
const { app, BrowserWindow, protocol } = require('electron');

const scheme = 'cad-revolve';
const origin = `${scheme}://local`;
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};
protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
}]);

let window;
app.whenReady().then(async () => {
  protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const relative = url.pathname.slice(1) || 'index.html';
    const type = mimeTypes[extname(relative)];
    if (request.method !== 'GET' || url.host !== 'local' || !type ||
        !/^(?:vendor\/)?[a-z0-9.-]+$/i.test(relative)) return new Response(null, { status: 404 });
    try {
      const bytes = await readFile(join(__dirname, 'web', relative));
      return new Response(bytes, { headers: { 'Content-Type': type } });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return new Response(null, { status: 404 });
    }
  });

  window = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  window.on('closed', () => { window = undefined; });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  if (process.env.CAD_REVOLVE_HIDDEN !== '1') window.once('ready-to-show', () => window.show());
  await window.loadURL(`${origin}/index.html`);
}).catch(error => {
  console.error(error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
