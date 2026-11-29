import {test} from 'node:test';
import assert from 'node:assert/strict';
import {polylineWidthInk} from './polyline-width.ts';
import {PolylineDraft} from './polyline-draft.ts';
import {History, parseDocument, serializeDocument} from './cad.ts';

const p = (x: number, y: number) => ({x, y});
const vertex = (x: number, y: number, start = 0, end = 0) => ({point:p(x,y), bulge:0, width:{start,end}});
const near = (actual: number, expected: number, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const polygonInk = (shape: Parameters<typeof polylineWidthInk>[0]) => polylineWidthInk(shape).filter(patch => patch.kind === 'polygon').map(patch => patch.points);
const hasPoint = (points: readonly {x:number;y:number}[], x:number, y:number) => points.some(point => Math.abs(point.x-x)<1e-9 && Math.abs(point.y-y)<1e-9);

test('straight full-width taper produces physical trapezoid and reversed geometry', () => {
  const forward = {kind:'polyline' as const, closed:false, vertices:[vertex(0,0,2,6),vertex(10,0)]};
  const polygons = polygonInk(forward);
  assert.equal(polygons.length,1);
  for (const [x,y] of [[0,1],[0,-1],[10,3],[10,-3]]) assert.ok(hasPoint(polygons[0],x,y));
  const reverse = polygonInk({kind:'polyline',closed:false,vertices:[vertex(10,0,6,2),vertex(0,0)]});
  assert.deepEqual(new Set(reverse[0].map(q=>`${q.x},${q.y}`)),new Set(polygons[0].map(q=>`${q.x},${q.y}`)));
});

test('zero-to-positive taper and closed strips preserve empty interior', () => {
  const triangle=polygonInk({kind:'polyline',closed:false,vertices:[vertex(0,0,0,4),vertex(10,0)]});
  assert.ok(hasPoint(triangle[0],0,0)); assert.ok(hasPoint(triangle[0],10,2)); assert.ok(hasPoint(triangle[0],10,-2));
  const closed=polygonInk({kind:'polyline',closed:true,vertices:[vertex(0,0,2,2),vertex(10,0,2,2),vertex(10,10,2,2),vertex(0,10,2,2)]});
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
  const ink=polygonInk({kind:'polyline',closed:false,vertices:[vertex(0,0,2,2),vertex(3,4)]});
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

test('dormant terminal widths survive native roundtrip; negative widths refuse atomically', () => {
  const history=new History();
  const entity={kind:'polyline' as const,id:'dormant',layerId:'0',closed:false,vertices:[vertex(0,0),{point:p(10,0),bulge:2,width:{start:4,end:6}}]};
  history.execute({type:'add',entity}); const restored=parseDocument(serializeDocument(history.document));
  const saved=restored.entities[0]; assert.equal(saved.kind,'polyline'); if(saved.kind!=='polyline') throw new Error('Expected polyline');
  assert.deepEqual(saved.vertices[1],entity.vertices[1]); assert.equal(saved.vertices[0].width,undefined);
  const invalid={...entity,id:'bad',vertices:[{point:p(0,0),bulge:1,width:{start:-2,end:2}},vertex(10,0)]};
  const revision=history.revision, before=history.document; assert.throws(()=>history.execute({type:'add',entity:invalid}));
  assert.equal(history.document,before); assert.equal(history.revision,revision);
});

test('width projection retains near-axis components or refuses lost lattice precision', () => {
  const nearAxis={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(10,0.000001)]};
  const ink=polygonInk(nearAxis); assert.ok(ink[0].some(q=>q.x < -9.9e-8 && q.y > .99));
  const tinyNormal={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(1e308,1e-100)]};
  assert.throws(()=>polygonInk(tinyNormal),/precision|represent|nearer/i);
  const translated={kind:'polyline' as const,closed:false,vertices:[vertex(1e16,0,2,2),vertex(1e16+10,10)]};
  assert.throws(()=>polygonInk(translated),/precision|represent|nearer/i);
  const working={kind:'polyline' as const,closed:false,vertices:[vertex(100,0,2,2),vertex(110,10)]};
  assert.equal(polygonInk(working).length,1);
});

test('width-sensitive editing refuses atomically with retained redo', () => {
  const history=new History();
  history.execute({type:'add',entity:{kind:'polyline',id:'wide',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}});
  history.execute({type:'rename',name:'Changed'}); history.undo();
  const before=history.document, revision=history.revision;
  for(const operation of [
    ()=>history.explodeEntities(['wide'],()=> 'part'),
    ()=>history.execute({type:'offset',targetId:'wide',newIds:['offset'],distance:1,side:p(0,2)}),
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
  const ink=polygonInk(member).flat();for(const [x,y] of [[98,200],[102,200],[94,220],[106,220]])assert.ok(hasPoint(ink,x,y),`${x},${y}`);
});

test('acute and reflex bevels and region hits use outside wedge in both traversal directions', async () => {
  const {selectInRegion}=await import('./selection.ts');
  const root=Math.SQRT1_2;
  for(const sign of [1,-1]) for(const dx of [5,-5]) {
    const end=p(10+dx,5*sign);
    const forward={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,2,2),vertex(10,0,2,2),{point:end,bulge:0}]};
    const polygons=polygonInk(forward);assert.equal(polygons.length,3);
    const wedge=polygons[2], outerY=-sign*Math.sign(dx)*root;
    assert.ok(hasPoint(wedge,10,0));assert.ok(hasPoint(wedge,10,-sign));assert.ok(hasPoint(wedge,10+root,outerY));
    const reverse={kind:'polyline' as const,closed:false,vertices:[vertex(end.x,end.y,2,2),vertex(10,0,2,2),vertex(0,0)]};
    const reversed=polygonInk(reverse);assert.equal(reversed.length,3);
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
    const ink=polygonInk(shape);assert.equal(ink.length,2);assert.ok(hasPoint(ink[0],10,1));assert.ok(hasPoint(ink[1],10,3));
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

test('curved 2→4 taper has analytic radial interior and exterior at endpoints and midpoint', async () => {
  const {selectInRegion}=await import('./selection.ts');
  const q=Math.SQRT1_2, h=new History();
  h.execute({type:'add',entity:{kind:'polyline',id:'curve',layerId:'0',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:p(0,5),bulge:0}]}});
  const hit=(x:number,y:number)=>selectInRegion(h.document,p(x-.002,y-.002),p(x+.002,y+.002),'crossing').includes('curve');
  for(const radius of [3.6,5,6.4])assert.equal(hit(radius*q,radius*q),true,`r=${radius}`);
  for(const radius of [3.4,6.6])assert.equal(hit(radius*q,radius*q),false,`r=${radius}`);
  assert.equal(hit(0,2.9),false);assert.equal(hit(0,3.1),true);assert.equal(hit(0,6.9),true);assert.equal(hit(0,7.1),false);
});

test('center-crossing width fills center without introducing false outer ink', async () => {
  const {selectInRegion}=await import('./selection.ts');
  const h=new History();h.execute({type:'add',entity:{kind:'polyline',id:'wide-arc',layerId:'0',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width:{start:12,end:12}},{point:p(0,5),bulge:0}]}});
  assert.deepEqual(selectInRegion(h.document,p(-.02,-.02),p(.02,.02),'crossing'),['wide-arc']);
  assert.deepEqual(selectInRegion(h.document,p(-5,-5),p(-4.9,-4.9),'crossing'),[]);
});

test('clockwise quarter and CCW major width bands preserve actual angular sectors and holes', async () => {
  const {selectInRegion}=await import('./selection.ts');const q=Math.SQRT1_2;
  for(const [bulge,end,inside,outside] of [
    [-(Math.SQRT2-1),p(0,-5),p(5*q,-5*q),p(-5*q,5*q)],
    [1+Math.SQRT2,p(0,-5),p(-5*q,5*q),p(5*q,-5*q)],
  ] as const){
    const h=new History();h.execute({type:'add',entity:{kind:'polyline',id:'band',layerId:'0',closed:false,vertices:[{point:p(5,0),bulge,width:{start:2,end:2}},{point:end,bulge:0}]}});
    const hit=(v:{x:number;y:number})=>selectInRegion(h.document,p(v.x-.01,v.y-.01),p(v.x+.01,v.y+.01),'crossing');
    assert.deepEqual(hit(inside),['band']);assert.deepEqual(hit(outside),[]);assert.deepEqual(hit(p(0,0)),[]);
  }
});

test('reflected rotated nested curved width preserves actual radial ink and hole', async () => {
  const {selectInRegion}=await import('./selection.ts');const h=new History();
  h.execute({type:'add',entity:{kind:'polyline',id:'member',layerId:'0',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:p(0,5),bulge:0}]}});
  h.execute({type:'define-block',blockId:'curved',name:'Curved',basePoint:p(0,0),sourceIds:['member']});
  h.execute({type:'add',entity:{kind:'insert',id:'instance',layerId:'0',blockId:'curved',position:p(100,200),rotation:90,scale:2,handedness:-1}});
  const q=10*Math.SQRT1_2,hit=(x:number,y:number)=>selectInRegion(h.document,p(x-.01,y-.01),p(x+.01,y+.01),'crossing');
  assert.ok(hit(100+q,200+q).includes('instance'));assert.ok(!hit(100,200).includes('instance'));
});

test('Break and Break at Point interpolate original straight width and preserve dormant terminal', () => {
  for(const reversed of [false,true]){
    const h=new History();h.execute({type:'add',entity:{id:'wide',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,2,6),{point:p(10,0),bulge:.5,width:{start:7,end:9}}]}});
    const before=h.document;h.breakEntity('wide',reversed?p(8,3):p(2,3),reversed?p(2,3):p(8,3),()=> 'second');
    const [a,b]=h.document.entities;assert.equal(a.id,'wide');assert.equal(b.id,'second');assert.ok(a.kind==='polyline'&&b.kind==='polyline');if(a.kind!=='polyline'||b.kind!=='polyline')throw new Error('expected polylines');
    near(a.vertices[0].width!.start,2);near(a.vertices[0].width!.end,2.8);near(b.vertices[0].width!.start,5.2);near(b.vertices[0].width!.end,6);
    assert.deepEqual(b.vertices.at(-1),{point:p(10,0),bulge:.5,width:{start:7,end:9}});assert.equal(a.vertices.at(-1)!.width,undefined);
    const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
  }
  const h=new History();h.execute({type:'add',entity:{id:'wide',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}});h.breakEntity('wide',p(5,2),undefined,()=> 'second');
  for(const e of h.document.entities){assert.equal(e.kind,'polyline');if(e.kind==='polyline')near(e.id==='wide'?e.vertices[0].width!.end:e.vertices[0].width!.start,4);}
});

test('curved taper slices preserve angular width gradient and actual radial ink', async () => {
  const {selectInRegion}=await import('./selection.ts');const q=Math.SQRT1_2;
  const h=new History();h.execute({type:'add',entity:{id:'arc',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:p(0,5),bulge:0}]}});
  h.breakEntity('arc',p(5*Math.cos(Math.PI/8),5*Math.sin(Math.PI/8)),p(5*Math.cos(3*Math.PI/8),5*Math.sin(3*Math.PI/8)),()=> 'second');
  const [a,b]=h.document.entities;assert.ok(a.kind==='polyline'&&b.kind==='polyline');if(a.kind!=='polyline'||b.kind!=='polyline')throw new Error('expected polylines');
  near(a.vertices[0].width!.start,2);near(a.vertices[0].width!.end,2.5);near(b.vertices[0].width!.start,3.5);near(b.vertices[0].width!.end,4);
  const hit=(r:number)=>selectInRegion(h.document,p(r*q-.002,r*q-.002),p(r*q+.002,r*q+.002),'crossing');assert.deepEqual(hit(5),[]);
  const angle=Math.PI/16;assert.deepEqual(selectInRegion(h.document,p(5*Math.cos(angle)-.002,5*Math.sin(angle)-.002),p(5*Math.cos(angle)+.002,5*Math.sin(angle)+.002),'crossing'),['arc']);
});

test('closed same-edge cuts wrap source seam and keep correct width-step channels', () => {
  const h=new History();h.execute({type:'add',entity:{id:'square',layerId:'0',kind:'polyline',closed:true,vertices:[vertex(0,0,2,6),vertex(10,0,10,10),vertex(10,10,4,4),vertex(0,10,8,8)]}});
  h.breakEntity('square',p(2,0),p(8,0),()=> 'unused');const e=h.document.entities[0];assert.equal(e.kind,'polyline');if(e.kind!=='polyline')throw new Error('expected polyline');
  assert.equal(e.closed,false);assert.deepEqual(e.vertices.map(v=>v.point),[p(8,0),p(10,0),p(10,10),p(0,10),p(0,0),p(2,0)]);
  near(e.vertices[0].width!.start,5.2);near(e.vertices[0].width!.end,6);assert.deepEqual(e.vertices[1].width,{start:10,end:10});
  near(e.vertices[4].width!.start,2);near(e.vertices[4].width!.end,2.8);assert.equal(e.vertices[5].width,undefined);
});

test('signed major center-crossing arcs split with interpolated widths in both traversals', () => {
  for(const sign of [1,-1])for(const reversed of [false,true]){
    const h=new History();const start=reversed?p(10,0):p(0,0),end=reversed?p(0,0):p(10,0),bulge=sign*(reversed?-2:2);
    h.execute({type:'add',entity:{id:'major',layerId:'0',kind:'polyline',closed:false,vertices:[{point:start,bulge,width:{start:12,end:16}},{point:end,bulge:0}]}});
    const middle=p(5,-10*sign);h.breakEntity('major',middle,undefined,()=> 'other');const [first,second]=h.document.entities;
    assert.ok(first.kind==='polyline'&&second.kind==='polyline');if(first.kind!=='polyline'||second.kind!=='polyline')throw new Error('expected polylines');
    near(first.vertices[0].width!.start,12);near(first.vertices[0].width!.end,14);near(second.vertices[0].width!.start,14);near(second.vertices[0].width!.end,16);
    assert.equal(Math.sign(first.vertices[0].bulge),Math.sign(bulge));assert.equal(Math.sign(second.vertices[0].bulge),Math.sign(bulge));
  }
});

test('translated cut that loses a cap direction refuses atomically while representable midpoint works', () => {
  const h=new History(), width=Math.SQRT2*2**34;
  h.execute({type:'add',entity:{kind:'polyline',id:'translated',layerId:'0',closed:false,vertices:[vertex(1e16,0,width,width),vertex(1e16+100,100)]}});
  h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  assert.throws(()=>h.breakEntity('translated',p(1e16,1),undefined,()=> 'part'),/precision|represent|nearer/i);
  assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  h.breakEntity('translated',p(1e16+50,50),undefined,()=> 'part');assert.equal(h.document.entities.length,2);
});

test('Join reverses outgoing taper and reports displaced dormant widths without activating them', () => {
  const h=new History();
  h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,2,6),{point:p(10,0),bulge:.25,width:{start:7,end:9}}]}},
    {type:'add',entity:{id:'reverse',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(20,0,8,4),{point:p(10,0),bulge:.5,width:{start:11,end:13}}]}}]);
  const before=h.document,report=h.joinEntities('seed',['reverse']);assert.equal(report.changed,true);assert.deepEqual(report.consumedIds,['reverse']);
  const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind!=='polyline')throw new Error('expected polyline');
  assert.deepEqual(out.vertices.map(v=>v.point),[p(0,0),p(10,0),p(20,0)]);
  assert.deepEqual(out.vertices[0].width,{start:2,end:6});assert.deepEqual(out.vertices[1].width,{start:4,end:8});assert.equal(out.vertices[2].width,undefined);assert.equal(out.vertices[1].bulge,0);
  assert.deepEqual(new Set(report.lostDormantWidths.map(x=>x.id)),new Set(['seed','reverse']));
  const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});

test('Join reverses signed major curved width, preserving actual centerline and visible ink', async () => {
  const {selectInRegion}=await import('./selection.ts');const h=new History();
  h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(-5,0,2,2),vertex(0,0)]}},
    {type:'add',entity:{id:'major',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(10,0),bulge:-2,width:{start:16,end:12}},{point:p(0,0),bulge:0}]}}]);
  const before=selectInRegion(h.document,p(4.9,-10.1),p(5.1,-9.9),'crossing');assert.ok(before.includes('major'));
  h.joinEntities('seed',['major']);const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind!=='polyline')throw new Error('expected polyline');
  assert.equal(out.vertices[1].bulge,2);assert.deepEqual(out.vertices[1].width,{start:12,end:16});
  assert.deepEqual(selectInRegion(h.document,p(4.9,-10.1),p(5.1,-9.9),'crossing'),['seed']);
});

test('source line joins compatible line while retaining incompatible wide candidate; no-op does not report dormant loss', () => {
  const h=new History();h.execute([{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(0,0),end:p(10,0)}},
    {type:'add',entity:{id:'extension',layerId:'0',kind:'line',start:p(12,0),end:p(20,0)}},
    {type:'add',entity:{id:'wide',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(10,0,2,4),{point:p(10,10),bulge:0,width:{start:3,end:5}}]}}]);
  const report=h.joinEntities('line',['extension','wide']);assert.equal(report.changed,true);assert.deepEqual(report.consumedIds,['extension']);assert.ok(report.skipped.some(item=>item.id==='wide'));
  assert.deepEqual(report.lostDormantWidths,[]);assert.ok(h.document.entities.some(item=>item.id==='wide'));
  h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  const noop=h.joinEntities('line',['wide']);assert.equal(noop.changed,false);assert.deepEqual(noop.lostDormantWidths,[]);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});

test('multiple Join retains unrelated branch and commits independent wide chain in one undo', () => {
  const h=new History();h.execute([{type:'add',entity:{id:'wide',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,2,4),vertex(10,0)]}},
    {type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(10,0),end:p(20,0)}},
    {type:'add',entity:{id:'branch-a',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(100,0),vertex(110,0)]}},
    {type:'add',entity:{id:'branch-b',layerId:'0',kind:'line',start:p(110,0),end:p(120,0)}},
    {type:'add',entity:{id:'branch-c',layerId:'0',kind:'line',start:p(110,0),end:p(110,10)}}]);
  const before=h.document,report=h.joinMultiple(['wide','line','branch-a','branch-b','branch-c']);assert.equal(report.changed,true);
  assert.ok(report.groups.some(group=>group.outputId==='wide'));assert.ok(report.skipped.some(item=>item.id.startsWith('branch')));
  assert.ok(h.document.entities.some(item=>item.id==='branch-a'));assert.ok(!h.document.entities.some(item=>item.id==='line'));h.undo();assert.deepEqual(h.document,before);
});

test('Join mixed closed cycle preserves actual seam widths and reports displaced dormant pair', () => {
  const h=new History();h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,2,6),{point:p(10,0),bulge:0,width:{start:7,end:9}}]}},
    {type:'add',entity:{id:'a',layerId:'0',kind:'line',start:p(10,0),end:p(10,10)}},
    {type:'add',entity:{id:'b',layerId:'0',kind:'line',start:p(10,10),end:p(0,10)}},
    {type:'add',entity:{id:'c',layerId:'0',kind:'line',start:p(0,10),end:p(0,0)}}]);
  const r=h.joinEntities('seed',['a','b','c']);assert.equal(r.changed,true);const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind!=='polyline')throw new Error('expected polyline');
  assert.equal(out.closed,true);assert.equal(out.vertices.length,4);assert.deepEqual(out.vertices[0].width,{start:2,end:6});assert.equal(out.vertices[1].width,undefined);
  assert.deepEqual(r.lostDormantWidths,[{id:'seed',width:{start:7,end:9}}]);
});

test('Join exact endpoint gap and locked connected candidate preserve document and redo', () => {
  const h=new History();h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:false}});
  h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}},
    {type:'add',entity:{id:'gap',layerId:'0',kind:'line',start:p(10+1e-12,0),end:p(20,0)}},
    {type:'add',entity:{id:'locked-line',layerId:'locked',kind:'line',start:p(10,0),end:p(10,10)}}]);
  h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:true}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  const no=h.joinEntities('seed',['gap']);assert.equal(no.changed,false);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  assert.throws(()=>h.joinEntities('seed',['locked-line']),/lock/i);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});

test('Trim wide straight target retains interpolated widths and original identity', () => {
  const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'target',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),{point:p(10,0),bulge:.5,width:{start:7,end:9}}]}},
    {type:'add',entity:{kind:'line',id:'a',layerId:'0',start:p(2,-10),end:p(2,10)}},{type:'add',entity:{kind:'line',id:'b',layerId:'0',start:p(8,-10),end:p(8,10)}}]);
  const before=h.document;h.execute({type:'trim',targetId:'target',boundaryIds:['b','a'],pick:p(5,1),splitId:'second'});
  const a=h.document.entities.find(e=>e.id==='target'),b=h.document.entities.find(e=>e.id==='second');assert.ok(a?.kind==='polyline'&&b?.kind==='polyline');if(a?.kind!=='polyline'||b?.kind!=='polyline')throw new Error('expected polyline');
  near(a.vertices[0].width!.start,2);near(a.vertices[0].width!.end,2.8);near(b.vertices[0].width!.start,5.2);near(b.vertices[0].width!.end,6);assert.deepEqual(b.vertices.at(-1),{point:p(10,0),bulge:.5,width:{start:7,end:9}});
  const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});

test('Trim quarter-arc taper at two analytic angular cuts preserves curved width channels', async () => {
  const {selectInRegion}=await import('./selection.ts');const h=new History(),a=Math.PI/8,b=3*Math.PI/8;
  h.execute([{type:'add',entity:{kind:'polyline',id:'arc',layerId:'0',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:p(0,5),bulge:0}]}},
   {type:'add',entity:{kind:'line',id:'a',layerId:'0',start:p(5*Math.cos(a),0),end:p(5*Math.cos(a),10)}},{type:'add',entity:{kind:'line',id:'b',layerId:'0',start:p(5*Math.cos(b),0),end:p(5*Math.cos(b),10)}}]);
  h.execute({type:'trim',targetId:'arc',boundaryIds:['a','b'],pick:p(5*Math.SQRT1_2,5*Math.SQRT1_2),splitId:'second'});
  const first=h.document.entities.find(e=>e.id==='arc'),second=h.document.entities.find(e=>e.id==='second');assert.ok(first?.kind==='polyline'&&second?.kind==='polyline');if(first?.kind!=='polyline'||second?.kind!=='polyline')throw new Error('expected polyline');
  near(first.vertices[0].width!.end,2.5);near(second.vertices[0].width!.start,3.5);near(first.vertices[0].bulge,Math.tan(Math.PI/32));near(second.vertices[0].bulge,Math.tan(Math.PI/32));
  const q=5*Math.SQRT1_2;assert.ok(!selectInRegion(h.document,p(q-.01,q-.01),p(q+.01,q+.01),'crossing').includes('arc'));
});

test('Trim closed wide path keeps wrapped complement, original step and cut terminal', () => {
  const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'square',layerId:'0',closed:true,vertices:[vertex(0,0,2,6),vertex(10,0,10,10),vertex(10,10,4,4),vertex(0,10,8,8)]}},
   {type:'add',entity:{kind:'line',id:'a',layerId:'0',start:p(2,-3),end:p(2,3)}},{type:'add',entity:{kind:'line',id:'b',layerId:'0',start:p(8,-3),end:p(8,3)}}]);
  h.execute({type:'trim',targetId:'square',boundaryIds:['a','b'],pick:p(5,0)});const e=h.document.entities.find(e=>e.id==='square');assert.equal(e?.kind,'polyline');if(e?.kind!=='polyline')throw new Error('expected polyline');
  assert.equal(e.closed,false);assert.deepEqual(e.vertices.map(v=>v.point),[p(8,0),p(10,0),p(10,10),p(0,10),p(0,0),p(2,0)]);
  near(e.vertices[0].width!.start,5.2);near(e.vertices[4].width!.end,2.8);assert.deepEqual(e.vertices[1].width,{start:10,end:10});assert.equal(e.vertices[5].width,undefined);
});

test('Trim invalid cut, finite miss and coincident overlap fail without losing redo', () => {
  const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'target',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}},
   {type:'add',entity:{kind:'line',id:'cut',layerId:'0',start:p(2,-2),end:p(2,2)}},
   {type:'add',entity:{kind:'line',id:'miss',layerId:'0',start:p(5,2),end:p(5,3)}},
   {type:'add',entity:{kind:'line',id:'overlap',layerId:'0',start:p(3,0),end:p(7,0)}}]);
  h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  for(const [boundary,pick] of [['cut',p(2,0)],['miss',p(5,0)],['overlap',p(5,0)]] as const){
    assert.throws(()=>h.execute({type:'trim',targetId:'target',boundaryIds:[boundary],pick,splitId:'new'}));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  }
});

test('Trim tangent duplicate station and signed major arcs keep one precise cut', () => {
  for(const sign of [1,-1]){
    const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'curve',layerId:'0',closed:false,vertices:[{point:p(0,0),bulge:sign,width:{start:2,end:6}},{point:p(10,0),bulge:0}]}},
     {type:'add',entity:{kind:'line',id:'a',layerId:'0',start:p(0,-5*sign),end:p(10,-5*sign)}},{type:'add',entity:{kind:'line',id:'b',layerId:'0',start:p(-10,-5*sign),end:p(20,-5*sign)}}]);
    h.execute({type:'trim',targetId:'curve',boundaryIds:['a','b'],pick:p(1,-3*sign)});const out=h.document.entities.find(e=>e.id==='curve');assert.equal(out?.kind,'polyline');if(out?.kind!=='polyline')throw new Error('expected polyline');
    near(out.vertices[0].point.x,5);near(out.vertices[0].point.y,-5*sign);near(out.vertices[0].width!.start,4);near(out.vertices[0].width!.end,6);near(out.vertices[0].bulge,sign*(Math.SQRT2-1));
    const major=new History();major.execute([{type:'add',entity:{kind:'polyline',id:'m',layerId:'0',closed:false,vertices:[{point:p(0,0),bulge:2*sign,width:{start:12,end:16}},{point:p(10,0),bulge:0}]}},
     {type:'add',entity:{kind:'line',id:'cut',layerId:'0',start:p(5,-20*sign),end:p(5,0)}}]);
    major.execute({type:'trim',targetId:'m',boundaryIds:['cut'],pick:p(0,0)});const piece=major.document.entities.find(e=>e.id==='m');assert.equal(piece?.kind,'polyline');if(piece?.kind!=='polyline')throw new Error('expected polyline');
    near(piece.vertices[0].point.x,5);near(piece.vertices[0].point.y,-10*sign);near(piece.vertices[0].width!.start,14);near(piece.vertices[0].width!.end,16);
  }
});

test('Trim shallow curved source keeps its signed bulge and interpolated width', () => {
  const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'shallow',layerId:'0',closed:false,vertices:[{point:p(0,0),bulge:1e-8,width:{start:2,end:6}},{point:p(10,0),bulge:0}]}},
   {type:'add',entity:{kind:'line',id:'cut',layerId:'0',start:p(5,-1),end:p(5,1)}}]);
  h.execute({type:'trim',targetId:'shallow',boundaryIds:['cut'],pick:p(1,0)});const e=h.document.entities.find(e=>e.id==='shallow');assert.equal(e?.kind,'polyline');if(e?.kind!=='polyline')throw new Error('expected polyline');
  assert.ok(e.vertices[0].bulge>0);near(e.vertices[0].point.x,5,1e-7);near(e.vertices[0].width!.start,4,1e-7);near(e.vertices[0].width!.end,6);
});

test('Extend both ends continues taper, clamps negative widths and preserves dormant facts', () => {
  for(const [startWidth,endWidth,endpoint,boundary,expected] of [
    [2,6,'end',15,{start:2,end:8}], [2,6,'start',-5,{start:0,end:6}],
    [6,2,'end',20,{start:6,end:0}], [6,2,'start',-5,{start:8,end:2}],
  ] as const){
    const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'target',layerId:'0',closed:false,vertices:[vertex(0,0,startWidth,endWidth),{point:p(10,0),bulge:.5,width:{start:7,end:9}}]}},
      {type:'add',entity:{kind:'line',id:'boundary',layerId:'0',start:p(boundary,-5),end:p(boundary,5)}}]);
    const before=h.document;h.execute({type:'extend',targetId:'target',boundaryIds:['boundary'],endpoint});const out=h.document.entities.find(e=>e.id==='target');assert.equal(out?.kind,'polyline');if(out?.kind!=='polyline')throw new Error('expected polyline');
    near(out.vertices[0].width?.start??0,expected.start);near(out.vertices[0].width?.end??0,expected.end);assert.deepEqual(out.vertices[1],{point:p(endpoint==='end'?boundary:10,0),bulge:.5,width:{start:7,end:9}});
    const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
  }
});

test('Extend quarter arc through finite boundary preserves signed source circle and taper', () => {
  const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'arc',layerId:'0',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:p(0,5),bulge:.75,width:{start:7,end:9}}]}},
    {type:'add',entity:{kind:'line',id:'cut',layerId:'0',start:p(-2.5,-1),end:p(-2.5,10)}}]);
  h.execute({type:'extend',targetId:'arc',boundaryIds:['cut'],endpoint:'end'});const e=h.document.entities.find(e=>e.id==='arc');assert.equal(e?.kind,'polyline');if(e?.kind!=='polyline')throw new Error('expected polyline');
  near(e.vertices[1].point.x,-2.5);near(e.vertices[1].point.y,5*Math.sqrt(3)/2);near(e.vertices[0].bulge,1/Math.sqrt(3));near(e.vertices[0].width!.start,2);near(e.vertices[0].width!.end,14/3);assert.equal(e.vertices[1].bulge,.75);assert.deepEqual(e.vertices[1].width,{start:7,end:9});
});

test('Extend finite miss, closed target and locked target fail atomically with redo', () => {
  const h=new History();h.execute([{type:'add',entity:{kind:'polyline',id:'target',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}},
   {type:'add',entity:{kind:'line',id:'miss',layerId:'0',start:p(15,1),end:p(15,2)}},
   {type:'add',entity:{kind:'polyline',id:'closed',layerId:'0',closed:true,vertices:[vertex(20,0,2,2),vertex(30,0,2,2),vertex(30,10,2,2)]}}]);
  h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  for(const targetId of ['target','closed']){assert.throws(()=>h.execute({type:'extend',targetId,boundaryIds:['miss'],endpoint:'end'}));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);}
});

test('negative width endpoint clamp changes prior gradient without inventing vertices', async () => {
  const {selectInRegion}=await import('./selection.ts');const h=new History();h.execute([{type:'add',entity:{id:'target',layerId:'0',kind:'polyline',closed:false,vertices:[vertex(0,0,6,2),vertex(10,0)]}},{type:'add',entity:{id:'boundary',layerId:'0',kind:'line',start:p(20,-5),end:p(20,5)}}]);
  const hit=()=>selectInRegion(h.document,p(9.99,1.24),p(10.01,1.26),'crossing').includes('target');assert.equal(hit(),false);
  h.execute({type:'extend',targetId:'target',boundaryIds:['boundary'],endpoint:'end'});const e=h.document.entities.find(x=>x.id==='target');assert.equal(e?.kind,'polyline');if(e?.kind!=='polyline')throw new Error('expected polyline');
  assert.equal(e.vertices.length,2);assert.deepEqual(e.vertices[0].width,{start:6,end:0});assert.equal(hit(),true);
});

test('Extend start of CCW arc and end of CW arc preserve signed source circle', () => {
  for(const [sign,endpoint,boundary,expectedPoint,expectedWidth] of [[1,'start', {start:p(0,-2.5),end:p(10,-2.5)},p(5*Math.sqrt(3)/2,-2.5),4/3],[-1,'end',{start:p(-2.5,-10),end:p(-2.5,1)},p(-2.5,-5*Math.sqrt(3)/2),14/3]] as const){
    const h=new History();h.execute([{type:'add',entity:{id:'arc',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(5,0),bulge:sign*(Math.SQRT2-1),width:{start:2,end:4}},{point:p(0,5*sign),bulge:0}]}},{type:'add',entity:{id:'boundary',layerId:'0',kind:'line',...boundary}}]);
    h.execute({type:'extend',targetId:'arc',boundaryIds:['boundary'],endpoint});const e=h.document.entities.find(x=>x.id==='arc');assert.equal(e?.kind,'polyline');if(e?.kind!=='polyline')throw new Error('expected polyline');
    const actual=endpoint==='start'?e.vertices[0].point:e.vertices[1].point;near(actual.x,expectedPoint.x);near(actual.y,expectedPoint.y);near(e.vertices[0].bulge,sign/Math.sqrt(3));near(endpoint==='start'?e.vertices[0].width!.start:e.vertices[0].width!.end,expectedWidth);
  }
});

test('Extend accepts a locked finite polyline boundary but refuses a locked target atomically', () => {
  const h=new History();h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:false}});
  h.execute([{type:'add',entity:{kind:'polyline',id:'target',layerId:'0',closed:false,vertices:[vertex(0,0,2,6),vertex(10,0)]}},{type:'add',entity:{kind:'polyline',id:'boundary',layerId:'locked',closed:false,vertices:[vertex(15,-5),vertex(15,5)]}}]);
  h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:true}});h.execute({type:'extend',targetId:'target',boundaryIds:['boundary'],endpoint:'end'});
  const out=h.document.entities.find(e=>e.id==='target');assert.equal(out?.kind,'polyline');if(out?.kind==='polyline')near(out.vertices[1].point.x,15);
  h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:true}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  assert.throws(()=>h.execute({type:'extend',targetId:'target',boundaryIds:['boundary'],endpoint:'start'}),/lock/i);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
