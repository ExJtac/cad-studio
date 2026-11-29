import {test} from 'node:test';import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {offsetGeometry} from '../src/offset.ts';import {writeDxf} from '../src/dxf.ts';import {writeFileSync} from 'node:fs';import {join} from 'node:path';
const p=(x:number,y:number)=>({x,y});
const singleOffset=(...args:Parameters<typeof offsetGeometry>)=>{const result=offsetGeometry(...args);assert.equal(result.length,1);return result[0];};
const L={kind:'polyline' as const,closed:false,vertices:[p(0,0),p(10,0),p(10,10)].map(point=>({point,bulge:0}))};
const square={kind:'polyline' as const,closed:true,vertices:[p(0,0),p(10,0),p(10,10),p(0,10)].map(point=>({point,bulge:0}))};
test('open L is a single oriented mitered path on either side',()=>{
 assert.deepEqual(singleOffset(L,2,p(5,3)),{kind:'polyline',closed:false,vertices:[p(0,2),p(8,2),p(8,10)].map(point=>({point,bulge:0}))});
 assert.deepEqual(singleOffset(L,2,p(5,-3)),{kind:'polyline',closed:false,vertices:[p(0,-2),p(12,-2),p(12,10)].map(point=>({point,bulge:0}))});
});
test('closed square and simple concave polygon preserve direction without collapse',()=>{
 assert.deepEqual(singleOffset(square,2,p(5,5)),{kind:'polyline',closed:true,vertices:[p(2,2),p(8,2),p(8,8),p(2,8)].map(point=>({point,bulge:0}))});
 assert.deepEqual(offsetGeometry(square,6,p(5,5)),[]);
 const concave={kind:'polyline' as const,closed:true,vertices:[p(0,0),p(8,0),p(8,3),p(3,3),p(3,8),p(0,8)].map(point=>({point,bulge:0}))};
 assert.deepEqual(singleOffset(concave,1,p(1.5,1.5)),{kind:'polyline',closed:true,vertices:[p(1,1),p(7,1),p(7,2),p(2,2),p(2,7),p(1,7)].map(point=>({point,bulge:0}))});
});
test('line, circle, arc offsets retain analytic type and reject degenerate radius',()=>{
 const l={kind:'line' as const,start:p(0,0),end:p(10,0)};
 assert.deepEqual(singleOffset(l,2,p(5,3)),{kind:'line',start:p(0,2),end:p(10,2)});
 const c={kind:'circle' as const,center:p(0,0),radius:5};
 assert.deepEqual(singleOffset(c,2,p(0,0)),{kind:'circle',center:p(0,0),radius:3});assert.throws(()=>singleOffset(c,5,p(0,0)));
 const a={kind:'arc' as const,center:p(0,0),radius:5,startAngle:350,sweepAngle:40};
 assert.deepEqual(singleOffset(a,2,p(10,0)),{...a,radius:7});
});
test('ambiguous, on-stroke, self-crossing and invalid offsets reject',()=>{
 for(const [shape,distance,side] of [[L,0,p(5,3)],[L,2,p(5,0)],[square,2,p(5,0)],[{kind:'polyline',closed:true,vertices:[p(0,0),p(10,10),p(0,10),p(10,0)].map(point=>({point,bulge:0}))},1,p(5,5)]] as const) assert.throws(()=>singleOffset(shape,distance,side));
});
test('repeated offsets keep source, layer, identities, history and native/DXF facts',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});
 h.execute({type:'add',entity:{id:'source',layerId:'trade',...L}});const before=h.document;
 h.execute({type:'offset',targetId:'source',newIds:['one'],distance:2,side:p(5,3)});h.execute({type:'offset',targetId:'source',newIds:['two'],distance:2,side:p(5,-3)});
 assert.deepEqual(new Set(h.document.entities.map(e=>e.id)),new Set(['source','one','two']));assert.ok(h.document.entities.every(e=>e.layerId==='trade'));
 assert.deepEqual(h.document.entities[0],{id:'source',layerId:'trade',...L});assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
 if(process.env.CAD_OUTPUT_DIR)writeFileSync(join(process.env.CAD_OUTPUT_DIR,'offset-control.dxf'),writeDxf(h.document).source);
 h.undo();h.undo();assert.deepEqual(h.document,before);h.redo();h.redo();assert.equal(h.document.entities.length,3);
 const old=h.document;assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds:['one'],distance:2,side:p(5,3)}));assert.equal(h.document,old);
});
test('locked and hidden source cannot be offset',()=>{
 for(const hidden of [false,true]){const h=new History();h.execute({type:'add',entity:{id:'source',layerId:'0',...L}});h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:!hidden,locked:!hidden}});const d=h.document;assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds:['new'],distance:2,side:p(5,3)}));assert.equal(h.document,d);}
});
test('equidistant open segments with conflicting oriented sides reject ambiguity',()=>{
 const shape={kind:'polyline' as const,closed:false,vertices:[p(0,0),p(10,0),p(12,0),p(12,8),p(-2,8),p(-2,4),p(0,4),p(10,4)].map(point=>({point,bulge:0}))};
 assert.throws(()=>singleOffset(shape,1,p(5,2)));
});
test('offsets cannot silently change requested distance at large coordinates',()=>{
 const dist=(shape:ReturnType<typeof singleOffset>,origin:number)=>{
  assert.equal(shape.kind,'line');if(shape.kind!=='line')return 0;
  return ((shape.start.y-origin)-(shape.start.x-origin))/Math.SQRT2;
 };
 const origin={kind:'line' as const,start:p(0,0),end:p(10,10)};
 const working=singleOffset(origin,2,p(0,10));assert.ok(Math.abs(dist(working,0)-2)<1e-12);
 const representable=singleOffset({kind:'line',start:p(1e16,1e16),end:p(1e16+10,1e16)},4,p(1e16,1e16+10));assert.equal(representable.kind,'line');if(representable.kind==='line')assert.equal(representable.start.y-1e16,4);
 const large={kind:'line' as const,start:p(1e16,1e16),end:p(1e16+10,1e16+10)};
 try{const result=singleOffset(large,2,p(1e16,1e16+10));assert.ok(Math.abs(dist(result,1e16)-2)<1e-12,'large-coordinate line offset changed physical distance');}catch(e){if(e instanceof assert.AssertionError) throw e;assert.match(String(e),/represent|precision/i);}
 try{const result=singleOffset({kind:'circle',center:p(0,0),radius:1e16},3,p(2e16,0));assert.equal(result.kind,'circle');if(result.kind==='circle')assert.equal(result.radius-1e16,3,'large-radius offset changed radial distance');}catch(e){if(e instanceof assert.AssertionError) throw e;assert.match(String(e),/represent|precision/i);}
});
test('result-set ID validation rejects wrong count and existing IDs without losing redo',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'source',layerId:'0',...L}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 for(const newIds of [[],['same','same'],['source']]){
  assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds,distance:2,side:p(5,3)}));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 }
 const result=h.offsetEntity('source',2,p(5,3),()=> 'new');assert.equal(result.changed,true);assert.deepEqual(result.outputIds,['new']);assert.equal(h.document.entities[0].id,'source');assert.equal(h.document.entities[1].layerId,'0');h.undo();assert.deepEqual(h.document,before);
});

test('raw offset retains shallow signed bulge and major curvature with explicit collapse',async()=>{
 const {polylineSegments}=await import('../src/polyline.ts');const {rawOffsetEdges}=await import('../src/offset-edges.ts');
 const edge=(bulge:number)=>polylineSegments({kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge},{point:p(10,0),bulge:0}]});
 for(const sign of [1,-1]){
  const shallow=rawOffsetEdges(edge(sign*1e-9),2)[0]?.displaced;assert.equal(shallow?.kind,'arc');if(shallow?.kind!=='arc')throw new Error('expected arc');assert.equal(shallow.bulge,sign*1e-9);assert.ok(Math.abs(shallow.midpoint.y-(2-sign*5e-9))<1e-12);
  const major=rawOffsetEdges(edge(sign*2),2*sign)[0]?.displaced;assert.equal(major?.kind,'arc');if(major?.kind!=='arc')throw new Error('expected arc');assert.ok(Math.abs(major.arc.radius-4.25)<1e-10);assert.equal(major.bulge,sign*2);
  assert.equal(rawOffsetEdges(edge(sign*2),7*sign)[0],undefined);
 }
});

test('support contacts distinguish tangent, two near roots, true miss and coincident lines',async()=>{
 const {polylineSegments}=await import('../src/polyline.ts');const {segmentContacts}=await import('../src/polyline-intersections.ts');
 const arc=polylineSegments({kind:'polyline',closed:false,vertices:[{point:p(-1,0),bulge:1},{point:p(1,0),bulge:0}]})[0];
 const horizontal=(y:number)=>({kind:'line' as const,start:p(-2,y),end:p(2,y)});
 const tangent=segmentContacts(horizontal(-1),arc,'trim','trim');assert.equal(tangent.kind,'points');if(tangent.kind==='points'){assert.equal(tangent.contacts.length,1);assert.deepEqual(tangent.contacts[0].point,p(0,-1));}
 const inside=segmentContacts(horizontal(-.999999999999999),arc,'trim','trim');assert.equal(inside.kind,'points');if(inside.kind==='points'){assert.equal(inside.contacts.length,2);const xs=inside.contacts.map(c=>c.point.x).sort((a,b)=>a-b);assert.ok(Math.abs(xs[0]+4.4703483581542956e-8)<1e-20);assert.ok(Math.abs(xs[1]-4.4703483581542956e-8)<1e-20);}
 const miss=segmentContacts(horizontal(-1.000000000000001),arc,'trim','trim');assert.equal(miss.kind,'points');if(miss.kind==='points')assert.equal(miss.contacts.length,0);
 assert.deepEqual(segmentContacts(horizontal(0),{kind:'line',start:p(5,0),end:p(10,0)},'line-all','line-all'),{kind:'coincident'});
});

test('shallow chord-local offsets retain bulge through translated native roundtrip',async()=>{
 const {polylineSegments}=await import('../src/polyline.ts');const {rawOffsetEdges}=await import('../src/offset-edges.ts');
 for(const origin of [0,1e6])for(const distance of [2,5]){
  const source={kind:'polyline' as const,closed:false,vertices:[{point:p(origin,origin),bulge:1e-9},{point:p(origin+10,origin),bulge:0}]};
  const displaced=rawOffsetEdges(polylineSegments(source),distance)[0]?.displaced;assert.equal(displaced?.kind,'arc');if(displaced?.kind!=='arc')throw new Error('expected arc');
  assert.equal(displaced.bulge,1e-9);assert.ok(Math.abs(displaced.midpoint.y-(origin+distance-5e-9))<2e-10);
  const h=new History();h.execute({type:'add',entity:{id:'result',layerId:'0',kind:'polyline',closed:false,vertices:[{point:displaced.start,bulge:displaced.bulge},{point:displaced.end,bulge:0}]}});
  assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
 }
 const unrepresentable={kind:'polyline' as const,closed:false,vertices:[{point:p(1e16,1e16),bulge:1e-9},{point:p(1e16+10,1e16),bulge:0}]};
 assert.throws(()=>rawOffsetEdges(polylineSegments(unrepresentable),5),/precision|represent|nearer/i);
});

test('raw offset gap modes retain distinct analytic sharp, fillet and chamfer corners',async()=>{
 const {polylineSegments}=await import('../src/polyline.ts');const {rawOffsetRuns}=await import('../src/offset-edges.ts');
 for(const reverse of [false,true]){
  const points=reverse?[p(10,10),p(10,0),p(0,0)]:[p(0,0),p(10,0),p(10,10)];const source={kind:'polyline' as const,closed:false,vertices:points.map(point=>({point,bulge:0}))};
  const signed=reverse?2:-2,edges=polylineSegments(source);
  const sharp=rawOffsetRuns(edges,false,signed,0);assert.equal(sharp.length,1);assert.equal(sharp[0].parts.length,2);nearPoint(sharp[0].parts[0].end,p(12,-2));
  const fillet=rawOffsetRuns(edges,false,signed,1);assert.equal(fillet.length,1);const round=fillet[0].parts.find(part=>part.provenance.kind==='gap');assert.ok(round);assert.ok(Math.abs(Math.abs(round.bulge)-(Math.SQRT2-1))<1e-12);
  for(const v of [round.start,round.end])assert.ok(Math.abs(Math.hypot(v.x-10,v.y)-2)<1e-12);
  const chamfer=rawOffsetRuns(edges,false,signed,2);assert.equal(chamfer.length,1);const gap=chamfer[0].parts.find(part=>part.provenance.kind==='gap');assert.ok(gap);assert.equal(gap.bulge,0);
  for(const v of [gap.start,gap.end])assert.ok(Math.abs(((v.x-10)-v.y)/Math.SQRT2-2)<1e-12);
 }
});
function nearPoint(actual:{x:number;y:number},expected:{x:number;y:number}){assert.ok(Math.hypot(actual.x-expected.x,actual.y-expected.y)<1e-10,`${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);}

test('topology split creates two contours atomically with exact IDs and preserves source',()=>{
 const points=[p(0,0),p(4,0),p(4,1.5),p(8,1.5),p(8,0),p(12,0),p(12,4),p(8,4),p(8,2.5),p(4,2.5),p(4,4),p(0,4)];
 const h=new History();h.execute({type:'add',entity:{kind:'polyline',id:'source',layerId:'0',closed:true,vertices:points.map(point=>({point,bulge:0}))}});
 const before=h.document,shapes=offsetGeometry(h.document.entities[0],.6,p(2,2),1);assert.equal(shapes.length,2);assert.ok(shapes.every(shape=>shape.kind==='polyline'&&shape.closed));
 h.execute({type:'rename',name:'Changed'});h.undo();const old=h.document,revision=h.revision;
 for(const newIds of [['same','same'],['source','new'],['only']]){assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds,distance:.6,side:p(2,2),gapMode:1}));assert.equal(h.document,old);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);}
 let n=0;const result=h.offsetEntity('source',.6,p(2,2),()=>`out-${++n}`,1);assert.equal(result.changed,true);assert.deepEqual(result.outputIds,['out-1','out-2']);assert.deepEqual(h.document.entities[0],before.entities[0]);assert.equal(h.document.entities.length,3);
 const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});

test('collapsed closed offset returns empty without allocating IDs or altering redo',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'source',layerId:'0',...square}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;let calls=0;
 const result=h.offsetEntity('source',6,p(5,5),()=>{calls++;return 'unused';});assert.equal(result.changed,false);assert.deepEqual(result.outputIds,[]);assert.equal(calls,0);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});

test('width lineage follows parallel stations and inserted gap endpoints, preserving dormant terminal',()=>{
 const source={kind:'polyline' as const,closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:6}},{point:p(10,0),bulge:0,width:{start:8,end:10}},{point:p(10,10),bulge:.5,width:{start:7,end:9}}]};
 const a=2*Math.SQRT2-2;
 for(const mode of [0,1,2] as const){
  const result=offsetGeometry(source,2,p(5,-3),mode);assert.equal(result.length,1);const out=result[0];assert.equal(out.kind,'polyline');if(out.kind!=='polyline')throw new Error('expected polyline');
  assert.deepEqual(out.vertices.at(-1),{point:p(12,10),bulge:.5,width:{start:7,end:9}});
  if(mode===0){assert.equal(out.vertices.length,3);assert.ok(Math.abs(out.vertices[0].width!.end-6.8)<1e-10);assert.ok(Math.abs(out.vertices[1].width!.start-7.6)<1e-10);}
  else {assert.equal(out.vertices.length,4);const first=mode===1?6:6+4*a/10,second=mode===1?8:8-2*a/10;
   assert.ok(Math.abs(out.vertices[0].width!.end-first)<1e-10);assert.ok(Math.abs(out.vertices[1].width!.start-first)<1e-10);assert.ok(Math.abs(out.vertices[1].width!.end-second)<1e-10);assert.ok(Math.abs(out.vertices[2].width!.start-second)<1e-10);
  }
 }
});

test('dumbbell neck topology does not retain below-distance bridge above collapse',()=>{
 const points=[p(0,0),p(4,0),p(4,1.5),p(8,1.5),p(8,0),p(12,0),p(12,4),p(8,4),p(8,2.5),p(4,2.5),p(4,4),p(0,4)];
 for(const scale of [1,1e-8]){
  const source={kind:'polyline' as const,closed:true,vertices:points.map(q=>({point:p(q.x*scale,q.y*scale),bulge:0}))};
  let out:ReturnType<typeof offsetGeometry>;
  try{out=offsetGeometry(source,(.5+1e-9)*scale,p(2*scale,2*scale),1);}catch(error){assert.match(String(error),/precision|represent|distinguish|resolve/i);continue;}
  assert.equal(out.length,2,'above-neck collapse must not retain a bridge');
  for(const shape of out){assert.equal(shape.kind,'polyline');if(shape.kind!=='polyline')continue;for(const v of shape.vertices){
   const x=v.point.x/scale,y=v.point.y/scale;if(x>4.1&&x<7.9)assert.ok(Math.min(Math.abs(y-1.5),Math.abs(y-2.5))>=.5+1e-9-1e-12,'bridge is closer than requested offset');
  }}
 }
});

test('dumbbell neck below collapse remains connected or reports unresolved precision',()=>{
 const points=[p(0,0),p(4,0),p(4,1.5),p(8,1.5),p(8,0),p(12,0),p(12,4),p(8,4),p(8,2.5),p(4,2.5),p(4,4),p(0,4)];
 const source={kind:'polyline' as const,closed:true,vertices:points.map(point=>({point,bulge:0}))};assert.equal(offsetGeometry(source,.49,p(2,2),1).length,1);
 const dv=new DataView(new ArrayBuffer(8));dv.setFloat64(0,.5);dv.setBigUint64(0,dv.getBigUint64(0)-1n);for(const distance of [.5-1e-9,dv.getFloat64(0)]){
  let out:ReturnType<typeof offsetGeometry>;try{out=offsetGeometry(source,distance,p(2,2),1);}catch(error){assert.match(String(error),/precision|represent|distinguish|resolve/i);continue;}
  assert.equal(out.length,1,'positive-width neck must stay connected');
 }
});

test('mixed tangent line/arc and opposing signed arc/arc offsets preserve editable bulges and widths',()=>{
 const q=Math.SQRT2-1,source={kind:'polyline' as const,closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:4}},{point:p(10,0),bulge:q,width:{start:6,end:8}},{point:p(15,5),bulge:.5,width:{start:3,end:7}}]};
 for(const [side,y,x] of [[p(5,3),2,13],[p(5,-3),-2,17]] as const)for(const mode of [0,1,2] as const){
  const out=offsetGeometry(source,2,side,mode);assert.equal(out.length,1);const shape=out[0];assert.equal(shape.kind,'polyline');if(shape.kind!=='polyline')throw new Error('expected polyline');
  nearPoint(shape.vertices[0].point,p(0,y));nearPoint(shape.vertices[1].point,p(10,y));nearPoint(shape.vertices[2].point,p(x,5));assert.ok(Math.abs(shape.vertices[1].bulge-q)<1e-12);
  assert.deepEqual(shape.vertices[0].width,{start:2,end:4});assert.deepEqual(shape.vertices[1].width,{start:6,end:8});assert.equal(shape.vertices[2].bulge,.5);assert.deepEqual(shape.vertices[2].width,{start:3,end:7});
 }
 const double={kind:'polyline' as const,closed:false,vertices:[{point:p(0,0),bulge:1,width:{start:2,end:4}},{point:p(10,0),bulge:-1,width:{start:6,end:8}},{point:p(20,0),bulge:0}]};
 for(const [side,a,b] of [[p(5,-6),-1,11],[p(5,-4),1,9]] as const){
  const out=offsetGeometry(double,1,side,1);assert.equal(out.length,1);const shape=out[0];assert.equal(shape.kind,'polyline');if(shape.kind!=='polyline')throw new Error('expected polyline');
  nearPoint(shape.vertices[0].point,p(a,0));nearPoint(shape.vertices[1].point,p(b,0));nearPoint(shape.vertices[2].point,p(20+a,0));assert.equal(shape.vertices[0].bulge,1);assert.equal(shape.vertices[1].bulge,-1);
 }
});

test('non-tangent line-to-arc corner supports all gap modes on both sides',()=>{
 const q=Math.SQRT2-1,source={kind:'polyline' as const,closed:false,vertices:[{point:p(0,0),bulge:0},{point:p(10,0),bulge:-q},{point:p(15,5),bulge:0}]};
 for(const mode of [0,1,2] as const){
  const inner=offsetGeometry(source,2,p(5,3),mode);assert.equal(inner.length,1);const one=inner[0];assert.equal(one.kind,'polyline');if(one.kind!=='polyline')throw new Error('expected polyline');nearPoint(one.vertices[0].point,p(0,2));nearPoint(one.vertices.at(-1)!.point,p(15,7));
  const outer=offsetGeometry(source,2,p(5,-3),mode);assert.equal(outer.length,1);const two=outer[0];assert.equal(two.kind,'polyline');if(two.kind!=='polyline')throw new Error('expected polyline');nearPoint(two.vertices[0].point,p(0,-2));nearPoint(two.vertices.at(-1)!.point,p(15,3));
  if(mode===0)nearPoint(two.vertices[1].point,p(15-Math.sqrt(5),-2));
  if(mode===1){nearPoint(two.vertices[1].point,p(10,-2));nearPoint(two.vertices[2].point,p(12,0));assert.ok(Math.abs(two.vertices[1].bulge-q)<1e-10);}
  if(mode===2){const a=two.vertices[1].point,b=two.vertices[2].point;for(const v of [a,b])assert.ok(Math.abs((v.x-10-v.y)/Math.SQRT2-2)<1e-9);}
 }
});

test('non-tangent arc-to-arc corner has sharp, fillet and chamfer loci',()=>{
 const q=Math.SQRT2-1,source={kind:'polyline' as const,closed:false,vertices:[{point:p(0,0),bulge:1},{point:p(10,0),bulge:q},{point:p(15,5),bulge:0}]};
 for(const mode of [0,1,2] as const){
  const out=offsetGeometry(source,1,p(5,-4),mode);assert.equal(out.length,1);const shape=out[0];assert.equal(shape.kind,'polyline');if(shape.kind!=='polyline')throw new Error('expected polyline');
  nearPoint(shape.vertices[0].point,p(1,0));nearPoint(shape.vertices.at(-1)!.point,p(14,5));
  if(mode===0)nearPoint(shape.vertices[1].point,p((15+Math.sqrt(7))/2,(5-Math.sqrt(7))/2));
  if(mode===1){nearPoint(shape.vertices[1].point,p(9,0));nearPoint(shape.vertices[2].point,p(10,1));assert.ok(Math.abs(shape.vertices[1].bulge+q)<1e-10);}
  if(mode===2)for(const v of [shape.vertices[1].point,shape.vertices[2].point])assert.ok(Math.abs(Math.abs((v.x-10-v.y)/Math.SQRT2)-1)<1e-9);
 }
});

test('Through point lies on finite offset including endpoint; beyond-end does not fabricate a result',async()=>{
 const {offsetRequestGeometry}=await import('../src/offset.ts');const line={kind:'line' as const,start:p(0,0),end:p(10,0)};
 for(const point of [p(5,2),p(0,2),p(10,2)]){const result=offsetRequestGeometry(line,{kind:'through',point});assert.deepEqual(result,[{kind:'line',start:p(0,2),end:p(10,2)}]);}
 assert.throws(()=>offsetRequestGeometry(line,{kind:'through',point:p(11,2)}),/through|finite|point|end/i);
 const circle=offsetRequestGeometry({kind:'circle',center:p(0,0),radius:5},{kind:'through',point:p(0,7)});assert.deepEqual(circle,[{kind:'circle',center:p(0,0),radius:7}]);
});

test('Through erase/current-layer transaction retains source on failure and restores it on Undo',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'dest',name:'Destination',color:'#ffffff',visible:true,locked:false}});
 h.execute({type:'add',entity:{kind:'line',id:'source',layerId:'0',start:p(0,0),end:p(10,0)}});h.execute({type:'activate-layer',id:'dest'});
 h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;let ids=0;
 assert.throws(()=>h.offsetEntityRequest('source',{kind:'through',point:p(11,2)},()=>`out-${++ids}`,{eraseSource:true,layer:'current'}));assert.equal(ids,0);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 const result=h.offsetEntityRequest('source',{kind:'through',point:p(5,2)},()=>`out-${++ids}`,{eraseSource:true,layer:'current'});assert.equal(result.changed,true);assert.equal(h.document.entities.some(e=>e.id==='source'),false);assert.equal(h.document.entities.find(e=>e.id==='out-1')?.layerId,'dest');
 h.undo();assert.deepEqual(h.document,before);
});

test('Through respects finite arc sweep and retains valid endpoint and interior picks', async () => {
 const {offsetRequestGeometry}=await import('../src/offset.ts');
 const arc={kind:'arc' as const,center:p(0,0),radius:5,startAngle:0,sweepAngle:90};
 for(const point of [p(7,0),p(0,7),p(7/Math.SQRT2,7/Math.SQRT2)]) {
  const result=offsetRequestGeometry(arc,{kind:'through',point});
  assert.equal(result.length,1);assert.equal(result[0].kind,'arc');
  if(result[0].kind==='arc')assert.ok(Math.abs(result[0].radius-7)<1e-12);
 }
 assert.throws(()=>offsetRequestGeometry(arc,{kind:'through',point:p(-7,0)}),/through|finite|point|arc/i);
});

test('split erase is one atomic transaction and empty or colliding results retain source and redo', () => {
 const points=[p(0,0),p(4,0),p(4,1.5),p(8,1.5),p(8,0),p(12,0),p(12,4),p(8,4),p(8,2.5),p(4,2.5),p(4,4),p(0,4)];
 const h=new History();h.execute({type:'add',entity:{kind:'polyline',id:'source',layerId:'0',closed:true,vertices:points.map(point=>({point,bulge:0}))}});
 h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.offsetEntityRequest('source',{kind:'distance',distance:.6,side:p(2,2)},()=> 'duplicate',{eraseSource:true,gapMode:1}));
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 let n=0;const result=h.offsetEntityRequest('source',{kind:'distance',distance:.6,side:p(2,2)},()=>`piece-${++n}`,{eraseSource:true,gapMode:1});
 assert.deepEqual(result.outputIds,['piece-1','piece-2']);assert.equal(h.document.entities.length,2);assert.ok(h.document.entities.every(e=>e.id!=='source'));
 h.undo();assert.deepEqual(h.document,before);
 const empty=new History();empty.execute({type:'add',entity:{id:'square',layerId:'0',...square}});empty.execute({type:'rename',name:'Changed'});empty.undo();const prior=empty.document;let allocated=0;
 const noResult=empty.offsetEntityRequest('square',{kind:'distance',distance:6,side:p(5,5)},()=>`unused-${++allocated}`,{eraseSource:true});
 assert.equal(noResult.changed,false);assert.equal(allocated,0);assert.equal(empty.document,prior);assert.equal(empty.canRedo,true);
});

test('Through corner derives an incident sharp, round or chamfer gap at its own distance', async () => {
 const {offsetRequestGeometry}=await import('../src/offset.ts');
 for(const mode of [0,1,2] as const) {
  const inside=offsetRequestGeometry(L,{kind:'through',point:p(8,2)},mode);
  assert.equal(inside.length,1);assert.equal(inside[0].kind,'polyline');
  if(inside[0].kind==='polyline')assert.ok(inside[0].vertices.some(v=>Math.hypot(v.point.x-8,v.point.y-2)<1e-10));
  const outside=offsetRequestGeometry(L,{kind:'through',point:p(12,-2)},mode);
  assert.equal(outside.length,1);assert.equal(outside[0].kind,'polyline');
  if(outside[0].kind!=='polyline')throw new Error('expected polyline');
  const vertices=outside[0].vertices;
  if(mode===0)assert.ok(vertices.some(v=>Math.hypot(v.point.x-12,v.point.y+2)<1e-10));
  if(mode===1){const arc=vertices.find(v=>v.bulge!==0);assert.ok(arc);assert.ok(Math.abs(Math.hypot(arc.point.x-10,arc.point.y)-Math.sqrt(8))<1e-10);assert.ok(Math.abs(arc.bulge-(Math.SQRT2-1))<1e-10);}
  if(mode===2){const [a,b]=vertices.slice(1,3).map(v=>v.point);assert.ok(Math.abs((b.x-a.x)*(-2-a.y)-(b.y-a.y)*(12-a.x))<1e-9);assert.ok((12-a.x)*(12-b.x)+(-2-a.y)*(-2-b.y)<=0);}
 }
});

test('Through a touching pair of rounded corners retains the full offset result', async () => {
 const {offsetRequestGeometry}=await import('../src/offset.ts');
 const points=[p(0,0),p(13,0),p(13,8),p(23,8),p(23,22),p(10,22),p(10,12),p(0,12)];
 const shape={kind:'polyline' as const,closed:true,vertices:points.map(point=>({point,bulge:0}))};
 const touch=offsetRequestGeometry(shape,{kind:'through',point:p(11.5,10)},1);
 const exact=offsetGeometry(shape,2.5,p(5,5),1);
 assert.deepEqual(touch,exact);assert.equal(touch.length,1);
 assert.equal(offsetGeometry(shape,2.5-1e-6,p(5,5),1).length,1);
 assert.equal(offsetGeometry(shape,2.5+1e-6,p(5,5),1).length,2);
});

test('Through erase respects blocked destination and source layers without consuming IDs or redo', () => {
 for(const blocked of ['locked','hidden'] as const){
  const h=new History();h.execute({type:'put-layer',layer:{id:'dest',name:'Destination',color:'#ffffff',visible:true,locked:false}});
  h.execute({type:'add',entity:{id:'source',layerId:'0',kind:'line',start:p(0,0),end:p(10,0)}});h.execute({type:'activate-layer',id:'dest'});
  h.execute({type:'put-layer',layer:{id:'dest',name:'Destination',color:'#ffffff',visible:blocked!=='hidden',locked:blocked==='locked'}});
  h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;let count=0;
  assert.throws(()=>h.offsetEntityRequest('source',{kind:'through',point:p(5,2)},()=>`out-${++count}`,{eraseSource:true,layer:'current'}));
  assert.equal(count,0);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  const working=h.offsetEntityRequest('source',{kind:'through',point:p(5,2)},()=>`out-${++count}`,{eraseSource:true,layer:'source'});
  assert.equal(working.changed,true);assert.equal(h.document.entities.find(e=>e.id==='out-1')?.layerId,'0');h.undo();assert.deepEqual(h.document,before);
  h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:blocked!=='hidden',locked:blocked==='locked'}});const blockedSource=h.document;count=0;
  assert.throws(()=>h.offsetEntityRequest('source',{kind:'through',point:p(5,2)},()=>`out-${++count}`,{eraseSource:true,layer:'source'}));assert.equal(count,0);assert.equal(h.document,blockedSource);
 }
});
