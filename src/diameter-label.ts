import type { PathCommand } from "fontkit";
import { angleComponents } from "./angles.ts";
import type { Point } from "./cad.ts";
import { glyphPathCost, layoutText, type InkPath, type TextLayout, type TextStyle } from "./typography.ts";

// An authored technical sign, sized relative to the numeric cap height.
export const diameterSign = "⌀";
const advanceFactor = 0.82;
const turn = 0.5522847498307936;
const axes = [{x:1,y:0},{x:0,y:1},{x:-1,y:0},{x:0,y:-1}] as const;
type Offset = (point: Point, direction: Point, distance: number) => Point;

function ink(commands: PathCommand[], minX: number, minY: number, maxX: number, maxY: number): InkPath {
  return { commands, bbox:{minX,minY,maxX,maxY,width:maxX-minX,height:maxY-minY} };
}

function symbol(center: Point, forward: Point, height: number, offset: Offset): readonly InkPath[] {
  const ring: PathCommand[] = [];
  const outer = axes.map(axis => offset(center,axis,height*0.32));
  for (const [radius, sign] of [[height*0.32,1],[height*0.245,-1]]) {
    const perimeter = sign === 1 ? outer : axes.map(axis => offset(center,axis,radius));
    ring.push({command:"moveTo",args:[perimeter[0].x,perimeter[0].y]});
    for (let index=0; index<4; index++) {
      const step = sign === 1 ? index : (4-index)%4;
      const next = (step+sign+4)%4;
      const u = offset(perimeter[step],axes[next],turn*radius);
      const v = offset(perimeter[next],axes[step],turn*radius);
      ring.push({command:"bezierCurveTo",args:[u.x,u.y,v.x,v.y,perimeter[next].x,perimeter[next].y]});
    }
    ring.push({command:"closePath",args:[]});
  }

  const diagonal = {x:(forward.x-forward.y)*Math.SQRT1_2,y:(forward.x+forward.y)*Math.SQRT1_2};
  const cross = {x:-diagonal.y,y:diagonal.x};
  const low = offset(center,diagonal,-height*0.43);
  const high = offset(center,diagonal,height*0.43);
  const corners = [offset(low,cross,-height*0.0375),offset(high,cross,-height*0.0375),
    offset(high,cross,height*0.0375),offset(low,cross,height*0.0375)];
  const slash: PathCommand[] = corners.map(({x,y},index) => ({command:index ? "lineTo" : "moveTo",args:[x,y]}));
  slash.push({command:"closePath",args:[]});
  return [
    ink(ring,outer[2].x,outer[3].y,outer[0].x,outer[1].y),
    ink(slash,Math.min(...corners.map(p=>p.x)),Math.min(...corners.map(p=>p.y)),Math.max(...corners.map(p=>p.x)),Math.max(...corners.map(p=>p.y))),
  ];
}

export function diameterSymbolCost(): number {
  const offset: Offset = (p,u,d) => ({x:p.x+u.x*d,y:p.y+u.y*d});
  return glyphPathCost(symbol({x:0,y:0},{x:1,y:0},1,offset));
}

export function layoutDiameterLabel(style: TextStyle, numeric: string, offset: Offset): TextLayout {
  const direction = angleComponents(style.rotation);
  const above = {x:-direction.y,y:direction.x};
  const advance = style.height*advanceFactor;
  const digits = layoutText({...style,text:numeric,position:offset(style.position,direction,advance/2)},"center");
  const signX = offset(style.position,direction,-(digits.advance+advance)/2+style.height*0.375);
  const center = offset(signX,above,style.height*0.45);
  const shapes = symbol(center,direction,style.height,offset);
  const min = {x:Math.min(digits.min.x,...shapes.map(path=>path.bbox.minX)),y:Math.min(digits.min.y,...shapes.map(path=>path.bbox.minY))};
  const max = {x:Math.max(digits.max.x,...shapes.map(path=>path.bbox.maxX)),y:Math.max(digits.max.y,...shapes.map(path=>path.bbox.maxY))};
  return {paths:[...shapes,...digits.paths],min,max,advance:digits.advance+advance};
}
