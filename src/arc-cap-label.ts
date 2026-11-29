import { Bezier } from "bezier-js";
import { angleComponents } from "./angles.ts";
import type { Point } from "./cad.ts";
import { glyphPathCost, layoutText, type InkPath, type TextLayout, type TextStyle } from "./typography.ts";

export const arcCapSign = "⌒";
export type ArcLengthSymbol = "before" | "above" | "none";
type Offset = (point: Point, axis: Point, amount: number) => Point;

function arcCap(center: Point, forward: Point, height: number, offset: Offset): InkPath {
  const up = {x:-forward.y,y:forward.x};
  const left = offset(center,forward,-height*0.31);
  const right = offset(center,forward,height*0.31);
  const atHeight = (point: Point, rise: number) => offset(point,up,height*rise);
  const outerControl = atHeight(center,0.62);
  const innerControl = atHeight(center,0.47);
  const innerRight = atHeight(right,-0.07);
  const innerLeft = atHeight(left,-0.07);
  const outer = new Bezier([left,outerControl,right]).bbox();
  const inner = new Bezier([innerRight,innerControl,innerLeft]).bbox();
  const minX = Math.min(outer.x.min,inner.x.min), maxX = Math.max(outer.x.max,inner.x.max);
  const minY = Math.min(outer.y.min,inner.y.min), maxY = Math.max(outer.y.max,inner.y.max);
  return {
    bbox:{minX,minY,maxX,maxY,width:maxX-minX,height:maxY-minY},
    commands:[
      {command:"moveTo",args:[left.x,left.y]},
      {command:"quadraticCurveTo",args:[outerControl.x,outerControl.y,right.x,right.y]},
      {command:"lineTo",args:[innerRight.x,innerRight.y]},
      {command:"quadraticCurveTo",args:[innerControl.x,innerControl.y,innerLeft.x,innerLeft.y]},
      {command:"closePath",args:[]},
    ],
  };
}

export function arcCapGlyphCost(): number {
  const offset: Offset = (point,axis,amount) => ({x:point.x+axis.x*amount,y:point.y+axis.y*amount});
  return glyphPathCost([arcCap({x:0,y:0},{x:1,y:0},1,offset)]);
}

export function layoutArcCapLabel(
  style: TextStyle, numeric: string, symbol: ArcLengthSymbol, offset: Offset,
): TextLayout {
  if (symbol === "none") return layoutText({...style,text:numeric},"center");
  const forward = angleComponents(style.rotation);
  const up = {x:-forward.y,y:forward.x};
  const advance = symbol === "before" ? style.height*0.88 : 0;
  const digits = layoutText({...style,text:numeric,position:offset(style.position,forward,advance/2)},"center");
  const center = symbol === "before"
    ? offset(offset(style.position,forward,-(digits.advance+advance)/2+style.height*0.40),up,style.height*0.37)
    : offset(style.position,up,style.height*1.21);
  const cap = arcCap(center,forward,style.height,offset);
  return {
    paths:[cap,...digits.paths],advance:digits.advance+advance,
    min:{x:Math.min(digits.min.x,cap.bbox.minX),y:Math.min(digits.min.y,cap.bbox.minY)},
    max:{x:Math.max(digits.max.x,cap.bbox.maxX),y:Math.max(digits.max.y,cap.bbox.maxY)},
  };
}
