import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const executable = process.argv[2];
if (!executable) throw new Error('Provide the path to the packaged executable.');
const profile = await mkdtemp(path.join(os.tmpdir(), 'cad-studio-smoke-'));
const child = spawn(executable, ['--remote-debugging-port=0', `--user-data-dir=${profile}`], {
  stdio: ['ignore', 'inherit', 'pipe'],
});
const exited = once(child, 'exit');
let socket;
try {
  const debuggerUrl = await new Promise((resolve, reject) => {
    let diagnostics = '';
    const timeout = setTimeout(() => reject(new Error('Desktop never started its DevTools endpoint.')), 12000);
    child.on('error', reject);
    child.on('exit', code => reject(new Error(`Desktop exited with code ${code}.`)));
    child.stderr.on('data', data => {
      process.stderr.write(data);
      diagnostics += data;
      const url = diagnostics.match(/DevTools listening on (ws:\/\/\S+)/)?.[1];
      if (url) {
        clearTimeout(timeout);
        resolve(url);
      }
    });
  });

  const endpoint = new URL('/json/list', debuggerUrl.replace(/^ws:/, 'http:'));
  let target;
  for (let attempt = 0; attempt < 80; attempt++) {
    const targets = await fetch(endpoint).then(response => response.json());
    target = targets.find(entry => entry.type === 'page' && entry.url.endsWith('/dist/index.html'));
    if (target) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(target, 'packaged window loads bundled index');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  const evaluate = (expression) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => {
      socket.removeEventListener('message', receive);
      reject(new Error('Timed out evaluating desktop application.'));
    }, 8000);
    function receive(event) {
      const packet = JSON.parse(event.data);
      if (packet.id !== id) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', receive);
      if (packet.error || packet.result.exceptionDetails) reject(new Error(JSON.stringify(packet.error ?? packet.result.exceptionDetails)));
      else resolve(packet.result.result.value);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
  });
  for (let attempt = 0; attempt < 80; attempt++) {
    const ready = await evaluate('!!document.querySelector("[data-testid=tool-line]")');
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const result = await evaluate(`(() => {
    const command = document.querySelector('#command-input');
    command.value = 'line -2.5,-4 16,12';
    command.form.requestSubmit();
    const geometry = document.querySelector('[data-kind=line]');
    const count = document.querySelector('#entity-count').textContent;
    document.querySelector('#undo').click();
    const undone = !document.querySelector('[data-kind=line]');
    document.querySelector('#redo').click();
    return {
      count, drawn: !!geometry, undone, redone: !!document.querySelector('[data-kind=line]'),
      secureSave: typeof window.cadDesktop?.saveNative, exposedRequire: typeof window.require,
    };
  })()`);
  assert.deepEqual(result, { count: '1 entity', drawn: true, undone: true, redone: true, secureSave: 'function', exposedRequire: 'undefined' });
  const transforms = await evaluate(`(() => {
    const command = document.querySelector('#command-input');
    const submit = text => {
      command.value = text;
      command.form.requestSubmit();
    };
    submit('arc 0,0 10 350 30');
    const arc = document.querySelector('[data-kind=arc]');
    arc.querySelector('.hit-target').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
    const properties = document.querySelector('#properties');
    const angle = () => [...properties.querySelectorAll('dt')].find(term => term.textContent === 'Start angle').nextElementSibling.textContent;
    const before = angle();
    submit('rotate 0,0 90');
    const rotated = angle();
    document.querySelector('#undo').click();
    const undone = angle();
    submit('text 2,3 4 0 "Panel Ω Я"');
    const label = document.querySelector('[data-kind=text]');
    submit('dimension aligned 0,0 3,4 0,5 1');
    const dimension = document.querySelector('[data-kind=dimension]');
    return {
      sweptPath: arc.querySelector('path').getAttribute('d').includes(' A '),
      before, rotated, undone,
      textOutline: label?.querySelector('path[data-filled]')?.getAttribute('d').startsWith('M '),
      textContent: label?.getAttribute('aria-label'),
      dimensionLabel: dimension?.getAttribute('aria-label'),
      dimensionHitParts: dimension?.querySelector('.hit-target')?.children.length,
    };
  })()`);
  assert.deepEqual(transforms, {
    sweptPath: true, before: '350°', rotated: '80°', undone: '350°',
    textOutline: true, textContent: 'Panel Ω Я', dimensionLabel: 'Dimension 5', dimensionHitParts: 6,
  });
  const drafting = await evaluate(`(() => {
    const lineTool = document.querySelector('[data-testid=tool-line]');
    lineTool.click();
    const input = document.querySelector('#coordinate-input');
    const enter = value => {
      input.value = value;
      input.form.requestSubmit();
    };
    const count = () => document.querySelectorAll('[data-kind=line]').length;
    enter('20,20');
    enter('@5<90');
    enter('@-5<0');
    const before = count();
    document.querySelector('#undo').click();
    const undone = count();
    const sequenceActive = lineTool.getAttribute('aria-pressed');
    enter('finish');
    document.querySelector('#snap-modes-none').click();
    document.querySelector('[data-testid=snap-mode-midpoint]').click();
    document.querySelector('[data-testid=snap-mode-endpoint]').click();
    return { before, undone, sequenceActive, finished: lineTool.getAttribute('aria-pressed'), mode: document.querySelector('#snap-mode-summary').textContent };
  })()`);
  assert.deepEqual(drafting, { before: 3, undone: 2, sequenceActive: 'true', finished: 'false', mode: 'Snap modes · 2 enabled' });
  console.log('PASS packaged macOS window loaded, exact line/arc/text/dimension commands worked, drafting and undo/redo worked, save bridge exposed without renderer Node access.');
} finally {
  socket?.close();
  child.kill('SIGTERM');
  await exited.catch(() => {});
  await rm(profile, { recursive: true, force: true });
}
