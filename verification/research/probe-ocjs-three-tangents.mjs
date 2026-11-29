import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const root=process.argv[2];
if(!root)throw Error('Pass isolated extracted package path; this probe installs nothing.');
const {default:init}=await import(pathToFileURL(root+'/dist/node.js').href);
const oc=await init({module:{wasmBinary:fs.readFileSync(root+'/dist/opencascade.full.wasm')}});
const owned=[];
const own=x=>(owned.push(x),x);
const line=(a,b,c)=>own(new oc.GccEnt_QualifiedLin(own(new oc.gp_Lin2d_4(a,b,c)),oc.GccEnt_Position.GccEnt_unqualified));
const circle=(x,y,r)=>own(new oc.GccEnt_QualifiedCirc(own(new oc.gp_Circ2d_2(own(new oc.gp_Ax2d_2(own(new oc.gp_Pnt2d_3(x,y)),own(new oc.gp_Dir2d_4(1,0)))),r,true)),oc.GccEnt_Position.GccEnt_unqualified));
const records=[];
try{
 const h=line(0,1,0),v=line(1,0,0),diagonal=line(3,4,-12);
 const solver=own(new oc.GccAna_Circ2d3Tan_4(h,v,diagonal,1e-10));
 assert.equal(solver.IsDone(),true);
 const result=[];
 for(let i=1;i<=solver.NbSolutions();i++){
  const s=own(solver.ThisSolution(i));const c=own(s.Location());
  const center={x:c.X(),y:c.Y()}; const radius=s.Radius();
  const contacts=[];
  for(const method of ['Tangency1','Tangency2','Tangency3']){
   const p=own(new oc.gp_Pnt2d_1());solver[method](i,0,0,p);contacts.push({x:p.X(),y:p.Y()});
  }
  assert.ok(Math.abs(Math.abs(center.x)-radius)<1e-8);
  assert.ok(Math.abs(Math.abs(center.y)-radius)<1e-8);
  assert.ok(Math.abs(Math.abs(3*center.x+4*center.y-12)/5-radius)<1e-8);
  result.push({center,radius,contacts});
 }
 assert.equal(result.length,4);
 assert.ok(result.some(s=>Math.abs(s.center.x-1)<1e-8 && Math.abs(s.center.y-1)<1e-8 && Math.abs(s.radius-1)<1e-8));
 records.push({case:'three-lines-3-4-5',solutions:result});
 const c1=circle(-3,0,1),c2=circle(3,0,1),c3=circle(0,4,1);
 for(const [name,Constructor,args] of [
  ['one-circle-two-lines','GccAna_Circ2d3Tan_3',[c3,h,v]],
  ['two-circles-one-line','GccAna_Circ2d3Tan_2',[c1,c2,h]],
  ['three-circles','GccAna_Circ2d3Tan_1',[c1,c2,c3]],
 ]){
  const solver=own(new oc[Constructor](...args,1e-10));
  assert.equal(solver.IsDone(),true);assert.ok(solver.NbSolutions()>0);
  const solutions=[];
  for(let i=1;i<=solver.NbSolutions();i++){
   const s=own(solver.ThisSolution(i)),c=own(s.Location());
   solutions.push({center:{x:c.X(),y:c.Y()},radius:s.Radius()});
  }
  records.push({case:name,solutions});
 }
 console.log(JSON.stringify({candidate:'opencascade.js',version:'2.0.0-beta.b5ff984',scope:'Isolated Node availability and three-line analytic controls; other combinations availability only, not completeness or reference-equivalence proof.',records},null,2));
}finally{
 for(const object of owned.reverse())object.delete();
}
