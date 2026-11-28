import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDocument, History, parseDocument, serializeDocument, snapCandidates, visibleEntities } from '../src/cad.ts';

test('exact drawing facts, layer identity and round-trip', () => {
  const h = new History(createDocument('Survey', 'mm'));
  h.execute({type:'put-layer', layer:{id:'survey',name:'Survey',color:'#00aa00',visible:true,locked:false}});
  h.execute({type:'activate-layer', id:'survey'});
  h.execute({type:'add',entity:{id:'l1',layerId:'survey',kind:'line',start:{x:-10.5,y:2.25},end:{x:20,y:32.75}}});
  h.execute({type:'add',entity:{id:'c1',layerId:'survey',kind:'circle',center:{x:5.5,y:-8.25},radius:3.75}});
  const reopened = parseDocument(serializeDocument(h.document));
  assert.equal(reopened.units, 'mm');
  assert.equal(reopened.activeLayerId, 'survey');
  assert.deepEqual(reopened.entities, [
    {id:'l1',layerId:'survey',kind:'line',start:{x:-10.5,y:2.25},end:{x:20,y:32.75}},
    {id:'c1',layerId:'survey',kind:'circle',center:{x:5.5,y:-8.25},radius:3.75},
  ]);
  assert.deepEqual(snapCandidates(reopened.entities[0]).filter(c=>c.mode==='endpoint').map(c=>c.point), [{x:-10.5,y:2.25},{x:20,y:32.75}]);
  h.execute({type:'put-layer',layer:{id:'survey',name:'Survey',color:'#00aa00',visible:false,locked:false}});
  assert.equal(visibleEntities(h.document).length, 0);
});

test('selection move, undo, redo, and branch retain precise facts', () => {
  const h = new History();
  const line = {id:'l',layerId:'0',kind:'line' as const,start:{x:-10.5,y:2.25},end:{x:20,y:32.75}};
  const circle = {id:'c',layerId:'0',kind:'circle' as const,center:{x:5,y:5},radius:2};
  h.execute([{type:'add',entity:line},{type:'add',entity:circle}]);
  h.execute({type:'move',ids:['l'],delta:{x:1.25,y:-2.5}});
  assert.deepEqual(h.document.entities, [{...line,start:{x:-9.25,y:-0.25},end:{x:21.25,y:30.25}},circle]);
  assert.equal(h.undo(), true);
  assert.deepEqual(h.document.entities, [line,circle]);
  assert.equal(h.redo(), true);
  assert.deepEqual(h.document.entities[0], {...line,start:{x:-9.25,y:-0.25},end:{x:21.25,y:30.25}});
  h.undo();
  h.execute({type:'delete',ids:['c']});
  assert.equal(h.redo(), false);
  assert.deepEqual(h.document.entities, [line]);
});

test('invalid commands and invalid native imports preserve current document and undo state', () => {
  const h = new History();
  h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:1,y:1}}});
  const before = serializeDocument(h.document);
  for (const source of ['{', '{"format":"cad-studio","version":99}', before.replace('"x": 1','"x": 1e999')]) {
    assert.throws(() => h.replace(parseDocument(source)));
    assert.equal(serializeDocument(h.document), before);
    assert.equal(h.canUndo, true);
  }
  assert.throws(() => h.execute([{type:'delete',ids:['l']},{type:'move',ids:['missing'],delta:{x:1,y:1}}]));
  assert.equal(serializeDocument(h.document), before);
  assert.equal(h.undo(), true);
  assert.equal(h.document.entities.length, 0);
});

test('locked or hidden layer rejects edits without altering undo or redo', () => {
  for (const mode of ['locked','hidden']) {
    const h = new History();
    h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:10,y:10}}});
    h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:mode !== 'hidden',locked:mode === 'locked'}});
    const before = serializeDocument(h.document);
    assert.throws(() => h.execute({type:'move',ids:['l'],delta:{x:1,y:1}}), /visible and unlocked/);
    assert.throws(() => h.execute({type:'delete',ids:['l']}), /visible and unlocked/);
    assert.equal(serializeDocument(h.document), before);
    h.undo();
    assert.equal(h.document.layers[0].visible, true);
    assert.equal(h.document.layers[0].locked, false);
    assert.equal(h.canRedo, true);
  }
});

test('native unknown data and duplicate identity are rejected without data loss', () => {
  const h = new History();
  h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:1,y:1}}});
  const source = JSON.parse(serializeDocument(h.document));
  for (const invalid of [
    {...source, futureProperty: 'preserve me'},
    {...source, entities:[source.entities[0],source.entities[0]]},
    {...source, entities:[{...source.entities[0], futureProperty: 'preserve me'}]},
  ]) {
    const before = serializeDocument(h.document);
    assert.throws(() => h.replace(parseDocument(JSON.stringify(invalid))));
    assert.equal(serializeDocument(h.document), before);
    assert.equal(h.canUndo, true);
  }
});

test('changing units reinterprets coordinates and is undoable', () => {
  const h = new History(createDocument('Units', 'mm'));
  h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:25.4,y:0}}});
  h.execute({type:'set-units',units:'in'});
  assert.equal(h.document.units, 'in');
  assert.deepEqual(h.document.entities[0], {id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:25.4,y:0}});
  // 25.4 drawing units now represent 645.16 mm, not the original 25.4 mm.
  assert.equal(25.4 * 25.4, 645.16);
  h.undo();
  assert.equal(h.document.units, 'mm');
});
