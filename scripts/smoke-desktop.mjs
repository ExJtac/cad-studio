import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

const executable = process.argv[2];
if (!executable) throw new Error('Provide the path to the packaged executable.');
const profile = await mkdtemp(path.join(os.tmpdir(), 'cad-studio-smoke-'));
const ownsProcessGroup = process.platform !== 'win32';
const child = spawn(executable, ['--remote-debugging-port=0', `--user-data-dir=${profile}`], {
  stdio: ['ignore', 'inherit', 'pipe'], detached: ownsProcessGroup,
});
const exited = once(child, 'exit').then(() => undefined, () => undefined);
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
  const call = (method, params) => new Promise((resolve, reject) => {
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
      if (packet.error) reject(new Error(JSON.stringify(packet.error)));
      else resolve(packet.result);
    }
    socket.addEventListener('message', receive);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const mouse = (type, position, buttons, modifiers = 0) => call('Input.dispatchMouseEvent', {
    type, ...position, buttons, modifiers, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }),
  });
  const click = async (position, modifiers = 0) => {
    await mouse('mouseMoved', position, 0, modifiers);
    await mouse('mousePressed', position, 1, modifiers);
    await mouse('mouseReleased', position, 0, modifiers);
  };
  let viewportReady = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    viewportReady = await evaluate(`(() => {
      const canvas = document.querySelector('#drawing');
      if (!canvas || !document.querySelector('[data-testid=tool-line]')) return false;
      const { width, height } = canvas.getBoundingClientRect();
      const axes = [...canvas.querySelectorAll('#axes line')];
      const matches = (attribute, extent) => axes.some(axis => Math.abs(Number(axis.getAttribute(attribute)) - extent) < 0.5);
      return width > 0 && height > 0 && matches('x2', width) && matches('y2', height);
    })()`);
    if (viewportReady) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(viewportReady, 'packaged canvas renders its measured viewport before pointer actions');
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
  const arcPosition = await evaluate(`(() => {
    const input = document.querySelector('#command-input');
    input.value = 'arc 0,0 10 350 30';
    input.form.requestSubmit();
    const path = document.querySelector('[data-kind=arc] .geometry');
    const local = path.getPointAtLength(path.getTotalLength() / 2);
    const point = new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM());
    const target = document.elementFromPoint(point.x, point.y)?.closest('[data-entity-id]');
    const events = [];
    const capture = new AbortController();
    const record = event => {
      if (events.length === 12) events.shift();
      events.push({
        type: event.type, x: event.clientX, y: event.clientY, buttons: event.buttons,
        pointerId: event.pointerId, trusted: event.isTrusted, time: event.timeStamp,
        entity: event.target.closest('[data-entity-id]')?.dataset.entityId,
      });
    };
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'lostpointercapture']) {
      document.addEventListener(type, record, { capture: true, signal: capture.signal });
    }
    window.smokeArcInput = { events, capture };
    return { x: point.x, y: point.y, hitId: target?.dataset.entityId, arcId: path.closest('[data-entity-id]').dataset.entityId };
  })()`);
  assert.equal(arcPosition.hitId, arcPosition.arcId, 'projected ARC point hits the committed entity');
  await click({ x: arcPosition.x, y: arcPosition.y });

  const transforms = await evaluate(`(() => {
    const command = document.querySelector('#command-input');
    const submit = text => {
      command.value = text;
      command.form.requestSubmit();
    };
    const arc = document.querySelector('[data-kind=arc]');
    const edit = document.querySelector('#edit-start-angle');
    const diagnostic = window.smokeArcInput;
    diagnostic.capture.abort();
    delete window.smokeArcInput;
    if (!edit) {
      throw new Error('ARC pointer did not select its hit target. ' + JSON.stringify({
        status: document.querySelector('#status').textContent,
        viewport: document.querySelector('#drawing').getBoundingClientRect().toJSON(),
        events: diagnostic.events,
      }));
    }
    const angle = () => document.querySelector('#edit-start-angle').value;
    const before = edit.value;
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
    sweptPath: true, before: '350', rotated: '80', undone: '350',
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
  const selection = await evaluate(`(() => {
    const input = document.querySelector('#command-input');
    input.value = 'line 80,35 85,38';
    input.form.requestSubmit();
    const geometry = [...document.querySelectorAll('[data-kind=line] .geometry')].at(-1);
    const box = geometry.getBoundingClientRect();
    return { from: { x: box.left - 6, y: box.top - 6 }, to: { x: box.right + 6, y: box.bottom + 6 } };
  })()`);
  await mouse('mouseMoved', selection.from, 0);
  await mouse('mousePressed', selection.from, 1);
  await mouse('mouseMoved', selection.to, 1);
  assert.equal(await evaluate('document.querySelector("[data-testid=selection-region]").dataset.selectionMode'), 'window');
  await mouse('mouseReleased', selection.to, 0);
  const edited = await evaluate(`(() => {
    const start = document.querySelector('#edit-start');
    const before = start.value;
    start.value = '@0,5';
    start.form.requestSubmit();
    return { before, after: document.querySelector('#edit-start').value };
  })()`);
  assert.deepEqual(edited, { before: '80, 35', after: '80, 40' });
  const edges = await evaluate(`(() => {
    const input = document.querySelector('#command-input');
    const submit = text => { input.value = text; input.form.requestSubmit(); };
    submit('line 40,-20 50,-20');
    submit('line 43,-22 43,-18');
    submit('line 47,-22 47,-18');
    const items = [...document.querySelectorAll('[data-kind=line]')].slice(-3);
    const positions = items.map(item => {
      const path = item.querySelector('.geometry');
      const local = path.getPointAtLength(path.getTotalLength() / 2);
      const point = new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM());
      return { x: point.x, y: point.y };
    });
    return { positions, ids: items.map(item => item.dataset.entityId), count: document.querySelectorAll('[data-kind=line]').length };
  })()`);
  await evaluate(`(() => {
    const events = [];
    const capture = new AbortController();
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      addEventListener(type, event => {
        events.push({
          type, x: event.clientX, y: event.clientY, shift: event.shiftKey,
          buttons: event.buttons, trusted: event.isTrusted,
          hit: event.target.closest?.('[data-entity-id]')?.dataset.entityId ?? null,
        });
        if (events.length > 24) events.shift();
      }, { capture: true, signal: capture.signal });
    }
    window.trimSmokeTrace = { events, capture };
  })()`);
  await click(edges.positions[1]);
  await click(edges.positions[2], 8);
  const trimInput = await evaluate(`(() => {
    const hit = ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-entity-id]')?.dataset.entityId ?? null;
    const selected = [...document.querySelectorAll('.geometry.selected')];
    return {
      expectedBoundaries: ${JSON.stringify(edges.ids.slice(1))},
      expectedTarget: ${JSON.stringify(edges.ids[0])},
      hits: ${JSON.stringify(edges.positions)}.map(hit),
      selected: selected.map(node => ({
        id: node.closest('[data-entity-id]')?.dataset.entityId,
        geometry: node.getAttribute('d') ?? node.getAttribute('points'),
      })),
    };
  })()`);
  await evaluate('document.querySelector("[data-testid=tool-trim]").click()');
  await click(edges.positions[0]);
  const trimOutput = await evaluate(`(() => {
    const { events, capture } = window.trimSmokeTrace;
    capture.abort();
    return {
      events, result: {
        message: document.querySelector('#status').textContent,
        count: document.querySelectorAll('[data-kind=line]').length,
      },
    };
  })()`);
  try {
    assert.deepEqual(trimOutput.result, { message: 'Target trimmed.', count: edges.count + 1 });
  } catch (error) {
    console.error('Packaged Trim smoke pointer evidence', { input: trimInput, output: trimOutput });
    throw error;
  }
  const extension = await evaluate(`(() => {
    const input = document.querySelector('#command-input');
    input.value = 'extend ${edges.ids[0]} end ${edges.ids[2]}';
    input.form.requestSubmit();
    return document.querySelector('#status').textContent;
  })()`);
  assert.equal(extension, 'Target extended.');
  const offsetSource = await evaluate(`(() => {
    document.querySelector('[data-testid=tool-select]').click();
    const input = document.querySelector('#command-input');
    input.value = 'line 82,-18 90,-18';
    input.form.requestSubmit();
    const items = [...document.querySelectorAll('[data-kind=line]')];
    const item = items.at(-1);
    const path = item.querySelector('.geometry');
    const local = path.getPointAtLength(path.getTotalLength() / 2);
    const point = new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM());
    return { x: point.x, y: point.y, count: items.length, id: item.dataset.entityId };
  })()`);
  await click({ x: offsetSource.x, y: offsetSource.y });
  await evaluate(`(() => {
    document.querySelector('[data-testid=tool-offset]').click();
    document.querySelector('#offset-distance').value = '2';
  })()`);
  await click({ x: offsetSource.x, y: offsetSource.y - 12 });
  const resultAfterOffset = await evaluate(`({
    message: document.querySelector('#status').textContent,
    count: document.querySelectorAll('[data-kind=line]').length,
    source: document.querySelector('[data-entity-id="${offsetSource.id}"] .geometry').classList.contains('selected'),
    distance: document.querySelector('#offset-distance').value,
  })`);
  assert.deepEqual(resultAfterOffset, { message: 'Offset created.', count: offsetSource.count + 1, source: true, distance: '2' });
  const polylinePosition = await evaluate(`(() => {
    document.querySelector('[data-testid=tool-select]').click();
    const input = document.querySelector('#command-input');
    input.value = 'polyline 80,27 90,27';
    input.form.requestSubmit();
    const item = [...document.querySelectorAll('[data-kind=polyline]')].at(-1);
    const path = item.querySelector('.geometry');
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    const global = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
    return { x: global.x, y: global.y, id: item.dataset.entityId };
  })()`);
  await click({ x: polylinePosition.x, y: polylinePosition.y });
  const bulgeResult = await evaluate(`(() => {
    const vertices = document.querySelector('#edit-vertices');
    vertices.value = ['80,27 | 1', '90,27 | -0.25'].join(String.fromCharCode(10));
    vertices.form.requestSubmit();
    return {
      arc: document.querySelector('[data-entity-id="${polylinePosition.id}"] .geometry').getAttribute('d'),
      vertices: document.querySelector('#edit-vertices').value,
    };
  })()`);
  assert.match(bulgeResult.arc, / A 20 20 0 0 0 /);
  assert.deepEqual(bulgeResult.vertices.split(String.fromCharCode(10)), ['80, 27 | 1', '90, 27 | -0.25']);
  const corner = await evaluate(`(() => {
    const input = document.querySelector('#command-input');
    const submit = text => { input.value = text; input.form.requestSubmit(); };
    submit('line 50,40 70,40');
    submit('line 70,40 70,60');
    const items = [...document.querySelectorAll('[data-kind=line]')].slice(-2);
    const positions = items.map(item => {
      const path = item.querySelector('.geometry');
      const local = path.getPointAtLength(path.getTotalLength() / 2);
      const screen = new DOMPoint(local.x, local.y).matrixTransform(path.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
    document.querySelector('[data-testid=tool-fillet]').click();
    document.querySelector('#fillet-radius').value = '60';
    return { positions, ids: items.map(item => item.dataset.entityId), arcs: document.querySelectorAll('[data-kind=arc]').length };
  })()`);
  await click(corner.positions[0]);
  assert.equal(await evaluate('document.querySelector("[data-corner-operand=first]").dataset.entityId'), corner.ids[0]);
  await click(corner.positions[1]);
  assert.match(await evaluate('document.querySelector("#status").textContent'), /no positive retained line length/);
  assert.equal(await evaluate('document.querySelector("[data-corner-operand=first]").dataset.entityId'), corner.ids[0]);
  await evaluate('document.querySelector("#fillet-radius").value = "2"');
  await click(corner.positions[1]);
  const fillet = await evaluate(`({
    message: document.querySelector('#status').textContent,
    count: document.querySelectorAll('[data-kind=arc]').length,
    pending: !!document.querySelector('[data-corner-operand=first]'),
  })`);
  assert.deepEqual(fillet, { message: 'Fillet applied.', count: corner.arcs + 1, pending: false });
  const chamfer = await evaluate(`(() => {
    const input = document.querySelector('#command-input');
    input.value = 'chamfer ${corner.ids[0]} start ${corner.ids[1]} end 1 1 no-trim';
    input.form.requestSubmit();
    return document.querySelector('#status').textContent;
  })()`);
  assert.equal(chamfer, 'Chamfer applied.');
  console.log('PASS packaged drafting, curved polylines, pointer Fillet recovery, numeric Chamfer, Properties, undo/redo and sandboxed save bridge.');
} finally {
  socket?.close();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    // The test profile deliberately draws unsaved geometry, so a normal close can wait on a save prompt.
    try {
      if (ownsProcessGroup) process.kill(-child.pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  await exited;
  await rm(profile, { recursive: true, force: true });
}
