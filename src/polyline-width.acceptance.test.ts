import {test} from 'node:test';
import assert from 'node:assert/strict';
import {polylineWidthInk} from './polyline-width.ts';
import {PolylineDraft} from './polyline-draft.ts';
import {History, parseDocument, serializeDocument} from './cad.ts';

const p = (x: number, y: number) => ({x, y});
const vertex = (x: number, y: number, start = 0, end = 0) => ({point:p(x,y), bulge:0, width:{start,end}});
const near = (actual: number, expected: number, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const hasPoint = (points: readonly {x:number;y:number}[], x:number, y:number) => points.some(point => Math.abs(point.x-x)<1e-9 && Math.abs(point.y-y)<1e-9);

test('straight full-width taper produces physical trapezoid and reversed geometry', () => {
  const forward = {kind:'polyline' as const, closed:false, vertices:[vertex(0,0,2,6),vertex(10,0)]};
  const polygons = polylineWidthInk(forward);
  assert.equal(polygons.length,1);
  for (const [x,y] of [[0,1],[0,-1],[10,3],[10,-3]]) assert.ok(hasPoint(polygons[0],x,y));
  const reverse = polylineWidthInk({kind:'polyline',closed:false,vertices:[vertex(10,0,6,2),vertex(0,0)]});
  assert.deepEqual(new Set(reverse[0].map(q=>`${q.x},${q.y}`)),new Set(polygons[0].map(q=>`${q.x},${q.y}`)));
});

test('zero-to-positive taper and closed strips preserve empty interior', () => {
  const triangle=polylineWidthInk({kind:'polyline',closed:false,vertices:[vertex(0,0,0,4),vertex(10,0)]});
  assert.ok(hasPoint(triangle[0],0,0)); assert.ok(hasPoint(triangle[0],10,2)); assert.ok(hasPoint(triangle[0],10,-2));
  const closed=polylineWidthInk({kind:'polyline',closed:true,vertices:[vertex(0,0,2,2),vertex(10,0,2,2),vertex(10,10,2,2),vertex(0,10,2,2)]});
  assert.ok(closed.length>=4); assert.ok(closed.every(poly=>poly.every(q=>q.x!==5 || q.y!==5)));
});

test('draft width carry and local Undo restore authored widths; one History transaction', () => {
  const draft=new PolylineDraft(p(0,0)); draft.setWidth(2,6); draft.append({kind:'line',end:p(10,0)});
  assert.deepEqual(draft.width,{start:6,end:6}); draft.setWidth(4,8); draft.append({kind:'line',end:p(10,10)});
  draft.undo(); assert.deepEqual(draft.width,{start:4,end:8});
  const history=new History();history.execute({type:'add',entity:{...draft.finish('open'),id:'width',layerId:'0'}});
  const parsed=parseDocument(serializeDocument(history.document)); assert.deepEqual(parsed,history.document); assert.equal(parsed.version,17);
  history.undo();assert.equal(history.document.entities.length,0);
});

test('oblique strip has Euclidean full-width offsets', () => {
  const ink=polylineWidthInk({kind:'polyline',closed:false,vertices:[vertex(0,0,2,2),vertex(3,4)]});
  assert.equal(ink.length,1);for(const [x,y] of [[-.8,.6],[.8,-.6],[2.2,4.6],[3.8,3.4]]) assert.ok(hasPoint(ink[0],x,y));
  near(Math.hypot(ink[0][0].x,ink[0][0].y),1);
});

test('selection and bounds use filled width but do not fill closed interior', async () => {
  const {selectInRegion} = await import('./selection.ts');
  const {bounds} = await import('./cad.ts');
  const history = new History();
  history.execute({type:'add',entity:{kind:'polyline',id:'strip',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}});
  assert.deepEqual(selectInRegion(history.document,p(4,1.5),p(6,1.8),'crossing'),['strip']);
  assert.deepEqual(selectInRegion(history.document,p(4,3.1),p(6,3.5),'crossing'),[]);
  assert.deepEqual(selectInRegion(history.document,p(-1,-2),p(11,2),'window'),[]);
  const box=bounds(history.document.entities)!; near(box.minY,-3);near(box.maxY,3);
  const square=new History();square.execute({type:'add',entity:{kind:'polyline',id:'square',layerId:'0',closed:true,vertices:[vertex(0,0,2,2),vertex(10,0,2,2),vertex(10,10,2,2),vertex(0,10,2,2)]}});
  assert.deepEqual(selectInRegion(square.document,p(4,4),p(6,6),'crossing'),[]);
  assert.deepEqual(selectInRegion(square.document,p(4,.5),p(6,.8),'crossing'),['square']);
});

test('genuine v16 fixture migrates without width invention; older wrapper rejects width fields', async () => {
  const {readFileSync} = await import('node:fs');
  const old=JSON.parse(readFileSync('acceptance/fixtures/m28-produced-v16.cadstudio','utf8'));
  const current=parseDocument(JSON.stringify(old)); assert.equal(current.version,17);
  const polylines=current.entities.filter(item=>item.kind==='polyline');
  assert.ok(polylines.length>0); assert.ok(polylines.every(item=>item.vertices.every(v=>v.width===undefined)));
  const malformed=JSON.parse(JSON.stringify(old)); const item=malformed.entities.find((e:any)=>e.kind==='polyline');
  item.vertices[0].width={start:2,end:2}; assert.throws(()=>parseDocument(JSON.stringify(malformed)));
});

test('active curved width refuses but dormant terminal widths survive native roundtrip', () => {
  const history=new History();
  const entity={kind:'polyline' as const,id:'dormant',layerId:'0',closed:false,vertices:[vertex(0,0),{point:p(10,0),bulge:2,width:{start:4,end:6}}]};
  history.execute({type:'add',entity}); const restored=parseDocument(serializeDocument(history.document));
  const saved=restored.entities[0]; assert.equal(saved.kind,'polyline'); if(saved.kind!=='polyline') throw new Error('Expected polyline');
  assert.deepEqual(saved.vertices[1],entity.vertices[1]); assert.equal(saved.vertices[0].width,undefined);
  const curved={...entity,id:'bad',vertices:[{point:p(0,0),bulge:1,width:{start:2,end:2}},vertex(10,0)]};
  const revision=history.revision, before=history.document; assert.throws(()=>history.execute({type:'add',entity:curved}));
  assert.equal(history.document,before); assert.equal(history.revision,revision);
});

test('width projection retains near-axis components or refuses lost lattice precision', () => {
  const nearAxis={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(10,0.000001)]};
  const ink=polylineWidthInk(nearAxis); assert.ok(ink[0].some(q=>q.x < -9.9e-8 && q.y > .99));
  const tinyNormal={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(1e308,1e-100)]};
  assert.throws(()=>polylineWidthInk(tinyNormal),/precision|represent|nearer/i);
  const translated={kind:'polyline' as const,closed:false,vertices:[vertex(1e16,0,2,2),vertex(1e16+10,10)]};
  assert.throws(()=>polylineWidthInk(translated),/precision|represent|nearer/i);
  const working={kind:'polyline' as const,closed:false,vertices:[vertex(100,0,2,2),vertex(110,10)]};
  assert.equal(polylineWidthInk(working).length,1);
});

test('width-sensitive editing refuses atomically with retained redo', () => {
  const history=new History();
  history.execute({type:'add',entity:{kind:'polyline',id:'wide',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}});
  history.execute({type:'rename',name:'Changed'}); history.undo();
  const before=history.document, revision=history.revision;
  for(const operation of [
    ()=>history.breakEntity('wide',p(2,0),p(5,0),()=> 'part'),
    ()=>history.explodeEntities(['wide'],()=> 'part'),
    ()=>history.execute({type:'offset',targetId:'wide',newId:'offset',distance:1,side:p(0,2)}),
    ()=>history.joinEntities('wide',[]),
  ]) {
    assert.throws(operation,/width/i); assert.equal(history.document,before); assert.equal(history.revision,revision); assert.equal(history.canRedo,true);
  }
  assert.equal(history.redo(),true);
});

test('scaled and reflected nested block preserves transformed ink, not just scalar widths', async () => {
  const {projectedEntities}=await import('./blocks.ts');
  const h=new History();h.execute({type:'add',entity:{kind:'polyline',id:'member',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}});
  h.execute({type:'define-block',blockId:'wide',name:'Wide',basePoint:p(0,0),sourceIds:['member']});
  h.execute({type:'add',entity:{kind:'insert',id:'instance',layerId:'0',blockId:'wide',position:p(100,200),rotation:90,scale:2,handedness:-1}});
  const group=projectedEntities(h.document).find(item=>item.owner.id==='instance')!;
  const member=group.members[0].entity;assert.equal(member.kind,'polyline');if(member.kind!=='polyline')throw new Error('expected polyline');
  assert.deepEqual(member.vertices[0].width,{start:4,end:12});
  const ink=polylineWidthInk(member).flat();for(const [x,y] of [[98,200],[102,200],[94,220],[106,220]])assert.ok(hasPoint(ink,x,y),`${x},${y}`);
});

test('acute and reflex bevels and region hits use outside wedge in both traversal directions', async () => {
  const {selectInRegion}=await import('./selection.ts');
  const root=Math.SQRT1_2;
  for(const sign of [1,-1]) for(const dx of [5,-5]) {
    const end=p(10+dx,5*sign);
    const forward={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(10,0,2,2),{point:end,bulge:0}]};
    const polygons=polylineWidthInk(forward);assert.equal(polygons.length,3);
    const wedge=polygons[2], outerY=-sign*Math.sign(dx)*root;
    assert.ok(hasPoint(wedge,10,0));assert.ok(hasPoint(wedge,10,-sign));assert.ok(hasPoint(wedge,10+root,outerY));
    const reverse={kind:'polyline' as const,closed:false,vertices:[vertex(end.x,end.y,2,2),vertex(10,0,2,2),vertex(0,0)]};
    const reversed=polylineWidthInk(reverse);assert.equal(reversed.length,3);
    assert.deepEqual(new Set(reversed[2].map(q=>`${q.x.toFixed(8)},${q.y.toFixed(8)}`)),new Set(wedge.map(q=>`${q.x.toFixed(8)},${q.y.toFixed(8)}`)));
    for(const shape of [forward,reverse]) {
      const h=new History();h.execute({type:'add',entity:{...shape,id:'join',layerId:'0'}});
      const x=10+root/3,y=(-sign+outerY)/3;
      assert.deepEqual(selectInRegion(h.document,p(x-.01,y-.01),p(x+.01,y+.01),'crossing'),['join']);
      assert.deepEqual(selectInRegion(h.document,p(11.2,-sign*1.2),p(11.3,-sign*1.3),'crossing'),[]);
    }
  }
});

test('collinear width steps and exact reversals retain butt caps without added wedges', () => {
  for(const end of [p(20,0),p(0,0)]) {
    const shape={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(10,0,6,6),{point:end,bulge:0}]};
    const ink=polylineWidthInk(shape);assert.equal(ink.length,2);assert.ok(hasPoint(ink[0],10,1));assert.ok(hasPoint(ink[1],10,3));
  }
});

test('self-overlapping strips remain selectable as filled union in both directions', async () => {
  const {selectInRegion}=await import('./selection.ts');
  for(const reverse of [false,true]) {
    const points=reverse?[p(4,0),p(10,0),p(0,0)]:[p(0,0),p(10,0),p(4,0)];
    const h=new History();h.execute({type:'add',entity:{id:'overlap',layerId:'0',kind:'polyline',closed:false,vertices:points.map((q,i)=>({point:q,bulge:0,...(i<2?{width:{start:2,end:2}}:{})}))}});
    assert.deepEqual(selectInRegion(h.document,p(4,.4),p(6,.6),'crossing'),['overlap']);
  }
});
