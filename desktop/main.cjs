const path = require('node:path');
const fs = require('node:fs/promises');
const { app, BrowserWindow, Menu, dialog, ipcMain } = require('electron');

async function saveDrawing(event, suggestedName, source) {
  const window = BrowserWindow.fromWebContents(event.sender);
  if (!window || event.senderFrame !== window.webContents.mainFrame) throw new Error('Invalid save origin.');
  if (typeof suggestedName !== 'string' || !suggestedName.endsWith('.cadstudio') ||
      path.basename(suggestedName) !== suggestedName || /[<>:"/\\|?*\u0000-\u001f]/.test(suggestedName) ||
      typeof source !== 'string') throw new Error('Invalid native drawing save request.');
  const target = await dialog.showSaveDialog(window, {
    title: 'Save CAD Studio drawing',
    defaultPath: suggestedName,
    filters: [{ name: 'CAD Studio drawing', extensions: ['cadstudio'] }],
    properties: ['showOverwriteConfirmation', 'createDirectory'],
  });
  if (target.canceled || !target.filePath) return false;

  const directory = await fs.mkdtemp(path.join(path.dirname(target.filePath), '.cad-studio-save-'));
  const staging = path.join(directory, 'drawing');
  try {
    await fs.writeFile(staging, source, { encoding: 'utf8', mode: 0o600, flush: true });
    await fs.rename(staging, target.filePath);
  } finally {
    await fs.rm(directory, { recursive: true, force: true }).catch(error => console.warn('CAD Studio save cleanup:', error));
  }
  return true;
}

function openWindow() {
  const window = new BrowserWindow({
    title: 'CAD Studio', width: 1440, height: 900, minWidth: 700, minHeight: 500,
    backgroundColor: '#101618', show: false,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning', message: 'Discard unsaved changes to this drawing?',
      buttons: ['Keep editing', 'Discard changes'], defaultId: 0, cancelId: 0,
    });
    if (choice === 1) event.preventDefault();
  });
  window.once('ready-to-show', () => window.show());
  window.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(() => {
  ipcMain.handle('cad:save-native', saveDrawing);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));
  openWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) openWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
