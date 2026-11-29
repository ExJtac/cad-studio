import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { rectangleConstruction, rectanglePlacementQuadrant } from '../src/rectangle.ts';

const p = (x:number,y:number) => ({x,y});
const near=(a:number,b:number,tolerance=1e-8)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b}`);
const point=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};
function signedArea(shape:any) {
  const vertices=shape.vertices, origin=vertices[0].point;
  let area=0;
  for(let i=0;i<vertices.length;i++) {
    const a=vertices[i].point,b=vertices[(i+1)%vertices.length].point,bulge=vertices[i].bulge;
    area+=((a.x-origin.x)*(b.y-origin.y)-(a.y-origin.y)*(b.x-origin.x))/2;
    if(bulge!==0) {
      const chord=Math.hypot(b.x-a.x,b.y-a.y),theta=4*Math.atan(bulge);
      const radius=chord*(1+bulge*bulge)/(4*Math.abs(bulge));
      area+=radius*radius*(theta-Math.sin(theta))/2;
    }
  }
  return area;
}
const absArea=(shape:any)=>Math.abs(signedArea(shape));
const radiusOf=(a:any,b:any)=>Math.hypot(b.point.x-a.point.x,b.point.y-a.point.y)*(1+a.bulge*a.bulge)/(4*Math.abs(a.bulge));

test('area solves include four fillet or chamfer cutouts independently of their arc/chord representation',()=>{
  const fillet=rectangleConstruction(p(0,0),{kind:'area',area:80,knownSide:'length',size:10},{corner:{kind:'fillet',radius:1}});
  near(fillet.length,10);near(fillet.width,(84-Math.PI)/10);near(absArea(fillet.polyline),80);near(fillet.area!,80);
  assert.equal(fillet.polyline.closed,true);assert.equal(fillet.polyline.vertices.length,8);
  const arcs=fillet.polyline.vertices.filter((v:any)=>v.bulge!==0);assert.equal(arcs.length,4);
  for(let i=0;i<fillet.polyline.vertices.length;i++){const v=fillet.polyline.vertices[i];if(v.bulge!==0){near(Math.abs(v.bulge),Math.SQRT2-1);near(radiusOf(v,fillet.polyline.vertices[(i+1)%fillet.polyline.vertices.length]),1);}}
  const chamfer=rectangleConstruction(p(0,0),{kind:'area',area:80,knownSide:'length',size:10},{corner:{kind:'chamfer',dx:1,dy:2}});
  near(chamfer.width,8.4);near(absArea(chamfer.polyline),80);assert.equal(chamfer.polyline.vertices.length,8);
  assert.ok(chamfer.polyline.vertices.every((v:any)=>v.bulge===0));
  const widthKnown=rectangleConstruction(p(0,0),{kind:'area',area:80,knownSide:'width',size:8.4},{corner:{kind:'chamfer',dx:1,dy:2}});
  near(widthKnown.length,10);near(absArea(widthKnown.polyline),80);
});

test('rotated dimension quadrants use axis-bound setbacks and retain exact requested area',()=>{
  const start=p(10,20),u=p(Math.sqrt(3)/2,.5),v=p(-.5,Math.sqrt(3)/2);
  for(const [quadrant,sx,sy] of [['++',1,1],['+-',1,-1],['-+',-1,1],['--',-1,-1]] as const){
    const result=rectangleConstruction(start,{kind:'dimensions',length:10,width:8.4},{rotation:30,quadrant,corner:{kind:'chamfer',dx:1,dy:2}});
    near(absArea(result.polyline),80);assert.equal(result.polyline.closed,true);
    const toLocal=(q:{x:number;y:number})=>{const x=q.x-start.x,y=q.y-start.y;return p((x*u.x+y*u.y)*sx,(x*v.x+y*v.y)*sy);};
    const local=result.polyline.vertices.map((vertex:any)=>toLocal(vertex.point));
    for(const expected of [p(1,0),p(9,0),p(10,2),p(10,6.4),p(9,8.4),p(1,8.4),p(0,6.4),p(0,2)]) {
      assert.ok(local.some((actual:any)=>Math.hypot(actual.x-expected.x,actual.y-expected.y)<1e-8),JSON.stringify({quadrant,expected,local}));
    }
  }
  point(p(10+10*u.x+8.4*v.x,20+10*u.y+8.4*v.y),p(14.460254037844386,32.274613391789285));
});

test('exact fillet and chamfer equality compact only zero spans and preserve closure',()=>{
  for(const [length,width,corner,count,arcs] of [
    [10,2,{kind:'fillet',radius:1},6,4], [2,2,{kind:'fillet',radius:1},4,4],
    [2,8,{kind:'chamfer',dx:1,dy:2},6,0], [2,4,{kind:'chamfer',dx:1,dy:2},4,0],
  ] as const){
    const result=rectangleConstruction(p(0,0),{kind:'dimensions',length,width},{corner});
    assert.equal(result.polyline.closed,true);assert.equal(result.polyline.vertices.length,count);
    assert.equal(result.polyline.vertices.filter((v:any)=>v.bulge!==0).length,arcs);
    for(let i=0;i<count;i++)assert.notDeepEqual(result.polyline.vertices[i].point,result.polyline.vertices[(i+1)%count].point);
    const expected=corner.kind==='fillet'?length*width-(4-Math.PI):length*width-4;
    near(absArea(result.polyline),expected);
  }
});

test('zero fillet and one-zero chamfer produce a sharp rectangle with no unused setback restriction',()=>{
  for(const corner of [{kind:'fillet' as const,radius:0},{kind:'chamfer' as const,dx:0,dy:1000},{kind:'chamfer' as const,dx:1000,dy:0}]){
    const result=rectangleConstruction(p(0,0),{kind:'dimensions',length:10,width:4},{corner});
    assert.equal(result.polyline.vertices.length,4);assert.ok(result.polyline.vertices.every((v:any)=>v.bulge===0));near(absArea(result.polyline),40);
  }
});

test('invalid dimensions, impossible area, and overlapping setbacks reject',()=>{
  for(const [definition,options] of [
    [{kind:'dimensions',length:0,width:4},{}], [{kind:'dimensions',length:10,width:Infinity},{}],
    [{kind:'area',area:10,knownSide:'length',size:10},{corner:{kind:'fillet',radius:1}}],
    [{kind:'area',area:30,knownSide:'length',size:10},{corner:{kind:'chamfer',dx:1,dy:2}}],
    [{kind:'dimensions',length:1.9999999999999998,width:4},{corner:{kind:'fillet',radius:1}}],
  ] as any) assert.throws(()=>rectangleConstruction(p(0,0),definition,options));
  assert.throws(()=>rectanglePlacementQuadrant(p(0,0),p(1,0),0),/axis|quadrant|direction/i);
});

test('History and native retain ordinary compacted polyline, failed edit preserves redo',()=>{
  const shape=rectangleConstruction(p(0,0),{kind:'dimensions',length:2,width:2},{corner:{kind:'fillet',radius:1}}).polyline;
  const h=new History();h.execute({type:'add',entity:{...shape,id:'rounded',layerId:'0'}});h.execute({type:'rename',name:'Changed'});h.undo();
  const before=h.document,revision=h.revision;
  assert.throws(()=>h.execute({type:'edit-geometry',id:'rounded',geometry:{kind:'polyline',closed:true,vertices:[]}}));
  assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('exact equality differs from adjacent representable overfit and underfit',()=>{
  const nextUp=(value:number)=>{const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,value);view.setBigUint64(0,view.getBigUint64(0)+1n);return view.getFloat64(0);};
  const nextDown=(value:number)=>{const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,value);view.setBigUint64(0,view.getBigUint64(0)-1n);return view.getFloat64(0);};
  assert.throws(()=>rectangleConstruction(p(0,0),{kind:'dimensions',length:nextDown(2),width:2},{corner:{kind:'fillet',radius:1}}));
  let underfit:ReturnType<typeof rectangleConstruction>;
  try { underfit=rectangleConstruction(p(0,0),{kind:'dimensions',length:nextUp(2),width:2},{corner:{kind:'fillet',radius:1}}); }
  catch(error) { assert.match(String(error),/precision|represent|nearer/i);return; }
  assert.ok(underfit.polyline.vertices.length>4,'a positive edge must not be merged into a circle');
});

test('small and translated fillets preserve actual radius and localized area or refuse explicitly',()=>{
  for(const [origin,scale] of [[p(0,0),1e-6],[p(1e9,-1e9),100]] as const){
    const shape=rectangleConstruction(origin,{kind:'dimensions',length:10*scale,width:4*scale},{corner:{kind:'fillet',radius:scale}}).polyline;
    near(absArea(shape)/(scale*scale),40-(4-Math.PI),1e-6);
    for(let i=0;i<shape.vertices.length;i++){const a=shape.vertices[i];if(a.bulge!==0)near(radiusOf(a,shape.vertices[(i+1)%shape.vertices.length])/scale,1,1e-6);}
  }
  assert.throws(()=>rectangleConstruction(p(1e16,1e16),{kind:'dimensions',length:10,width:4},{corner:{kind:'fillet',radius:1}}),/precision|represent|nearer/i);
});

test('rotated opposite corner resolves actual signed quadrant and local dimensions',()=>{
  const start=p(10,20),u=p(Math.sqrt(3)/2,.5),v=p(-.5,Math.sqrt(3)/2);
  for(const [sx,sy,quadrant] of [[1,1,'++'],[1,-1,'+-'],[-1,1,'-+'],[-1,-1,'--']] as const){
    const opposite=p(start.x+sx*10*u.x+sy*4*v.x,start.y+sx*10*u.y+sy*4*v.y);
    const shape=rectangleConstruction(start,{kind:'corners',opposite},{rotation:30});
    near(shape.length,10);near(shape.width,4);near(absArea(shape.polyline),40);
    assert.equal(rectanglePlacementQuadrant(start,opposite,30),quadrant);
    assert.ok(shape.polyline.vertices.some((vertex:any)=>Math.hypot(vertex.point.x-opposite.x,vertex.point.y-opposite.y)<1e-8));
  }
});

test('extreme sharp aspect ratio preserves finite requested area without needless overflow',()=>{
  for(const rotation of [0,90]) for(const knownSide of ['length','width'] as const){
    const result=rectangleConstruction(p(0,0),{kind:'area',area:1,knownSide,size:1e-300},{rotation});
    near(result.area!,1,1e-12);near(absArea(result.polyline),1,1e-12);
    near((knownSide==='length'?result.width:result.length)/1e300,1,1e-12);
    assert.equal(result.polyline.vertices.length,4);
  }
});

test('extreme aspect chamfer area resolves the same geometry as its direct dimensions',()=>{
  const corner={kind:'chamfer' as const,dx:1e-301,dy:1e299};
  const byArea=rectangleConstruction(p(0,0),{kind:'area',area:1,knownSide:'length',size:1e-300},{corner});
  const direct=rectangleConstruction(p(0,0),{kind:'dimensions',length:1e-300,width:1.02e300},{corner});
  near(byArea.width/1.02e300,1,1e-12);near(absArea(byArea.polyline),1,1e-12);
  near(absArea(direct.polyline),1,1e-12);
  assert.equal(byArea.polyline.vertices.length,8);assert.equal(direct.polyline.vertices.length,8);
});

test('rotated placement on a theoretical axis refuses while nearby quadrants remain distinct',()=>{
  const a=17*Math.PI/180,u=p(Math.cos(a),Math.sin(a)),n=p(-u.y,u.x);
  assert.throws(()=>rectanglePlacementQuadrant(p(0,0),p(10*u.x,10*u.y),17),/axis|quadrant/i);
  assert.equal(rectanglePlacementQuadrant(p(0,0),p(10*u.x+1e-6*n.x,10*u.y+1e-6*n.y),17),'++');
  assert.equal(rectanglePlacementQuadrant(p(0,0),p(10*u.x-1e-6*n.x,10*u.y-1e-6*n.y),17),'+-');
  assert.equal(rectanglePlacementQuadrant(p(0,0),p(10,1e-300),0),'++');
});

test('constructed polyline remains editable and transforms through existing History owners',()=>{
  const shape=rectangleConstruction(p(0,0),{kind:'dimensions',length:10,width:4},{corner:{kind:'fillet',radius:1}}).polyline;
  const h=new History();h.execute({type:'add',entity:{...shape,id:'shape',layerId:'0'}});
  const edited={...shape,vertices:shape.vertices.map((v:any)=>({...v,point:p(v.point.x+3,v.point.y-2)}))};
  h.execute({type:'edit-geometry',id:'shape',geometry:edited});
  h.execute({type:'scale',ids:['shape'],base:p(0,0),factor:2});
  const result=h.document.entities[0];assert.ok(result.kind==='polyline');assert.equal(result.id,'shape');assert.equal(result.layerId,'0');
  near(absArea(result),4*(40-(4-Math.PI)));
  for(let i=0;i<result.vertices.length;i++){const v=result.vertices[i];if(v.bulge!==0)near(radiusOf(v,result.vertices[(i+1)%result.vertices.length]),2);}
  h.undo();assert.deepEqual(h.document.entities[0],{...edited,id:'shape',layerId:'0'});
  assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});
