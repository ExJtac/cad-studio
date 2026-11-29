// Independent observations of the pinned Cavalier Contours JS package; no app integration.
// CAD_COMPONENT_MODULE must name the extracted package's dist/index.js.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const modulePath=process.env.CAD_COMPONENT_MODULE;
if(!modulePath) throw new Error('Set CAD_COMPONENT_MODULE to the pinned component dist/index.js');
const archive=process.env.CAD_COMPONENT_ARCHIVE;
if(!archive) throw new Error('Set CAD_COMPONENT_ARCHIVE to the pinned npm tarball');
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const archiveSha=sha(archive),moduleSha=sha(modulePath);
assert.equal(archiveSha,'64dddc20858007b2b0a494320444ca5170f7fa4cf0afa5a95bbeff06c0a9b564','unexpected npm archive');
assert.equal(moduleSha,'1216b476713e68abe9a022963c70a328de9e57bb9c23b8b3fe0e0afce9331528','unexpected entry module');
const {plineOpen,plineClosed}=await import(pathToFileURL(resolve(modulePath)).href);
const offset=(points,distance,closed=false,extra={})=>(closed?plineClosed:plineOpen)(points).parallelOffsetOpt(distance,{handleSelfIntersects:true,...extra}).map(path=>({closed:path.isClosed,vertices:[...path.iterVertexes()]}));
const close=(a,b,t=1e-10)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const q=Math.SQRT2-1;
for(const [d,r] of [[2,3],[-2,7]]){
 const [path]=offset([[5,0,q],[0,5,0]],d);assert.equal(path.vertices.length,2);
 close(path.vertices[0].x,r);close(path.vertices[0].y,0);close(path.vertices[1].x,0);close(path.vertices[1].y,r);close(path.vertices[0].bulge,q);
}
for(const [d,end] of [[2,13],[-2,17]]){
 const [path]=offset([[0,0,0],[10,0,q],[15,5,0]],d);assert.equal(path.vertices.length,3);
 close(path.vertices[0].y,d);close(path.vertices[1].x,10);close(path.vertices[1].y,d);close(path.vertices[2].x,end);close(path.vertices[2].y,5);close(path.vertices[1].bulge,q);
}
const [major]=offset([[5,0,1+Math.SQRT2],[0,-5,0]],2);close(major.vertices[0].x,3);close(major.vertices[1].y,-3);close(major.vertices[0].bulge,1+Math.SQRT2);
const [rounded]=offset([[0,0,0],[10,0,0],[10,10,0]],-2);assert.equal(rounded.vertices.length,4);close(rounded.vertices[1].bulge,q);close(rounded.vertices[1].x,10);close(rounded.vertices[1].y,-2);close(rounded.vertices[2].x,12);close(rounded.vertices[2].y,0);
const dumbbell=[[0,0,0],[4,0,0],[4,1.5,0],[8,1.5,0],[8,0,0],[12,0,0],[12,4,0],[8,4,0],[8,2.5,0],[4,2.5,0],[4,4,0],[0,4,0]];
const split=offset(dumbbell,.6,true);assert.equal(split.length,2);assert.ok(split.every(path=>path.closed));
const small=offset(dumbbell.map(([x,y,b])=>[x*1e-8,y*1e-8,b]),.6e-8,true);
const shallow=offset([[0,0,1e-9],[10,0,0]],2);
const touching=offset(dumbbell,.5,true);
const observations={archiveSha256:archiveSha,entryModuleSha256:moduleSha,identityScope:'archive and entry module checked; imported dependent module bytes are not independently matched to archive by this verifier',working:'quarter R3/R7, tangent line/arc both sides, one major control, round gap, ordinary dumbbell split',
 limitations:{defaultSmallDumbbellContours:small.length,expectedSmallDumbbellContours:2,shallowOutputBulge:shallow[0]?.vertices[0]?.bulge,authoredShallowBulge:1e-9,touchingContourCount:touching.length,touchingRepeatedPositions:touching[0]?.vertices.length-new Set(touching[0]?.vertices.map(v=>`${v.x},${v.y}`)).size},
 scope:'Raw candidate observations only; no proof of exact AutoCAD behavior, production suitability, topology completeness or provenance.'};
console.log(JSON.stringify(observations,null,2));
