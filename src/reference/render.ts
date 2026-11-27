import {drawWordmark} from '../wordmark.ts';
import {gameText} from '../i18n/game.ts';
import {fitText,type FittedText} from '../i18n/layout.ts';
import {textLines,textFont} from './text.ts';
import {Clip,type Runtime} from './runtime.ts';
import {type Shape,type Fill,type Color,type Matrix,identity,multiply} from './types.ts';
type Edge=number[];
const reverse=(e:Edge):Edge=>e.length===4?[e[2],e[3],e[0],e[1]]:[e[4],e[5],e[2],e[3],e[0],e[1]];
/** Connect fill edges into contours; a separate move for every edge erases fills. */
export function contours(input:Edge[]):string{
  const starts=new Map<string,Edge[]>();for(const e of input){const k=e[0]+','+e[1];const a=starts.get(k)??[];a.push(e);starts.set(k,a);}
  let result='';
  for(const rows of starts.values())while(rows.length){let e=rows.pop()!;const sx=e[0],sy=e[1];result+=`M${sx} ${sy}`;let count=0;
    while(e){result+=e.length===4?`L${e[2]} ${e[3]}`:`Q${e[2]} ${e[3]} ${e[4]} ${e[5]}`;const x=e[e.length-2],y=e[e.length-1];if(x===sx&&y===sy){result+='Z';break;}const next=starts.get(x+','+y)?.pop();if(!next)break;e=next;if(++count>input.length)throw Error('Contour cycle');}
  }
  return result;
}
export function interpolateEdge(a:number[],b:number[],t:number):number[]{
  if(a.length!==b.length){const quadratic=(e:number[])=>e.length===6?e:[e[0],e[1],(e[0]+e[2])/2,(e[1]+e[3])/2,e[2],e[3]];a=quadratic(a);b=quadratic(b);}
  if(t===0)return [...a];if(t===1)return [...b];return a.map((v,i)=>v+(b[i]-v)*t);
}
const compose=(a:Color,b:Color):Color=>({mult:[0,1,2,3].map(i=>(a.mult?.[i]??256)*(b.mult?.[i]??256)/256),add:[0,1,2,3].map(i=>(a.add?.[i]??0)+(b.add?.[i]??0)*(a.mult?.[i]??256)/256)});
function rgba(c:number[],cx:Color):string{const n=c.map((v,i)=>Math.max(0,Math.min(255,v*(cx.mult?.[i]??256)/256+(cx.add?.[i]??0))));return `rgba(${n[0]},${n[1]},${n[2]},${n[3]/255})`;}
export class Renderer {
  canvas:HTMLCanvasElement;ctx:CanvasRenderingContext2D;rt:Runtime;cache=new WeakMap<Shape,{fills:Path2D[];lines:Path2D[]}>();showBoxes=false;private morphCache=new Map<string,Shape>();private textCache=new Map<string,FittedText>();
  constructor(canvas:HTMLCanvasElement,rt:Runtime){this.canvas=canvas;this.rt=rt;this.ctx=canvas.getContext('2d')!;}
  paths(s:Shape){let cached=this.cache.get(s);if(cached)return cached;
    const fills=s.fills.map((_,i)=>{const edges:Edge[]=[];for(const [f0,f1,,e] of s.edges){if(f0===i+1)edges.push(e);if(f1===i+1)edges.push(reverse(e));}return new Path2D(contours(edges));});
    const lines=s.lines.map((_,i)=>{let p='';for(const [,,l,e] of s.edges)if(l===i+1)p+=`M${e[0]} ${e[1]}`+(e.length===4?`L${e[2]} ${e[3]}`:`Q${e[2]} ${e[3]} ${e[4]} ${e[5]}`);return new Path2D(p);});
    cached={fills,lines};this.cache.set(s,cached);return cached;
  }
  fill(f:Fill,cx:Color):string|CanvasGradient{
    if(f.type===0)return rgba(f.color!,cx);
    const ctx=this.ctx;ctx.save();ctx.transform(...(f.m??identity()));const r=16384/20;const g=f.type===16?ctx.createLinearGradient(-r,0,r,0):ctx.createRadialGradient(0,0,0,0,0,r);ctx.restore();for(const [stop,c] of f.stops??[])g.addColorStop(Math.max(0,Math.min(1,stop)),rgba(c,cx));return g;
  }
  shape(s:Shape,cx:Color):void{const p=this.paths(s),ctx=this.ctx;for(let i=0;i<s.fills.length;i++){ctx.fillStyle=this.fill(s.fills[i],cx);ctx.fill(p.fills[i],'evenodd');}for(let i=0;i<s.lines.length;i++){const l=s.lines[i];if(l.color[3]===0)continue;ctx.lineWidth=Math.max(.05,l.w);ctx.strokeStyle=rgba(l.color,cx);ctx.lineCap='round';ctx.lineJoin='round';ctx.stroke(p.lines[i]);}}
  morph(id:number,r:number):Shape{const key=id+':'+r,cached=this.morphCache.get(key);if(cached)return cached;const s=this.rt.data.morphs[id],t=r/65535;const lerp=(a:number,b:number)=>a+(b-a)*t;const arr=(a:number[],b:number[])=>a.map((v,i)=>lerp(v,b[i]??v));const result:Shape={bounds:arr(s.bounds,s.endBounds) as Shape['bounds'],edges:s.start.edges.map((e,i)=>[e[0],e[1],e[2],interpolateEdge(e[3],s.end.edges[i]?.[3]??e[3],t)]),fills:s.start.fills.map((f,i)=>{const g=s.end.fills[i]??f;return {type:f.type,color:f.color?arr(f.color,g.color!):undefined,m:f.m?arr(f.m,g.m!) as Matrix:undefined,stops:f.stops?.map(([v,c],j)=>[lerp(v,g.stops![j][0]),arr(c,g.stops![j][1])])};}),lines:s.start.lines.map((l,i)=>({w:lerp(l.w,s.end.lines[i].w),color:arr(l.color,s.end.lines[i].color)}))};this.morphCache.set(key,result);if(this.morphCache.size>256)this.morphCache.delete(this.morphCache.keys().next().value!);return result;}
  clip(c:Clip,cx:Color={},maskOnly=false):void{
    if(c.dead||!c.visible||c.alpha<=0)return;
    const ctx=this.ctx,d=this.rt.data;ctx.save();ctx.transform(...c.m);const color=compose(cx,c.color);color.mult??=[256,256,256,256];color.mult[3]*=Math.max(0,Math.min(100,c.alpha))/100;
    if(!maskOnly&&[1238,1241,1243].includes(c.id)){this.logo(c,color);ctx.restore();return;}
    const s=d.shapes[c.id];
    if(maskOnly){if(s){for(const p of this.paths(s).fills)ctx.clip(p,'evenodd');}else{const b=c.bounds();ctx.beginPath();ctx.rect(b[0],b[1],b[2]-b[0],b[3]-b[1]);ctx.clip();}}
    else if(s)this.shape(s,color);
    else if(d.morphs[c.id])this.shape(this.morph(c.id,c.ratio),color);
    else if(d.texts[c.id]){
      const original=d.texts[c.id];const b=[...original.bounds];
      if([1226,1227,1228,1231,1232].includes(c.id)){const center=(b[0]+b[2])/2;b[0]=center-84;b[2]=center+84;}
      if([1272,1275,1276,1283,1292,1293].includes(c.id))b[2]=b[0]+([1289,1292,1293].includes(c.id)?36:78);
      if(c.id===1289){b[1]+=7;b[3]+=7;}
      if([1299,1300].includes(c.id))b[2]=Math.min(b[2],298);
      if([1295,1308].includes(c.id))b[2]=54;if([1322,1324,1333].includes(c.id))b[2]=59;
      if(c.id===1331)b[2]=315;if(c.id===1334)b[2]=295;
      let v=original.variable?this.rt.resolve(original.variable,c.parent??c):undefined;if(v===undefined)v=original.text;
      const plain=original.html?textLines(String(v??''),true,{size:original.size,color:original.color,align:original.align}).map(line=>line.runs.map(run=>run.text).join('')).join('\n').trim():String(v??'');
      const translated=gameText(c.id,plain);const t={...original,text:translated,html:false,wordWrap:original.wordWrap||[1258,1298,1299,1300,1302,1303,1307,1331,1334].includes(c.id)||translated.includes('\n'),size:original.size};v=translated;
      const left=b[0]+2+(t.leftMargin??0),right=b[2]-2-(t.rightMargin??0),width=Math.max(1,right-left),height=Math.max(1,b[3]-b[1]-4),leading=t.leading??0;
      const cacheKey=JSON.stringify([translated,t.size,width,height,t.wordWrap,leading]);let fitted=this.textCache.get(cacheKey);
      if(!fitted){fitted=fitText(translated,t.size,width,height,!!t.wordWrap,leading,(text,size)=>{ctx.font=textFont({size,color:t.color,align:t.align});return ctx.measureText(text).width;});this.textCache.set(cacheKey,fitted);if(this.textCache.size>512)this.textCache.delete(this.textCache.keys().next().value!);}
      ctx.save();ctx.beginPath();ctx.rect(b[0],b[1],b[2]-b[0],b[3]-b[1]);ctx.clip();ctx.textBaseline='top';ctx.textAlign='left';ctx.font=textFont({size:fitted.size,color:t.color,align:t.align});ctx.fillStyle=rgba(t.color,color);
      let y=b[1]+2;for(const [index,line]of fitted.lines.entries()){const w=ctx.measureText(line).width,x=t.align===2?left+(width-w)/2:t.align===1?right-w:left+(index===0?(t.indent??0):0);ctx.fillText(line,x,y);y+=fitted.size+leading;}
      ctx.restore();
    }
    const children=[...c.children.values()].sort((a,b)=>a.depth-b.depth);let activeMask=0;
    for(const child of children){
      if(activeMask&&child.depth>activeMask){ctx.restore();activeMask=0;}
      if(child.mask){if(activeMask)ctx.restore();ctx.save();activeMask=child.mask;const shape=d.shapes[child.id]??(d.morphs[child.id]?this.morph(child.id,child.ratio):undefined);const transformed=new Path2D();if(shape){for(const path of this.paths(shape).fills)transformed.addPath(path,new DOMMatrix(child.m));}else{const b=child.bounds(),p=new Path2D();p.rect(b[0],b[1],b[2]-b[0],b[3]-b[1]);transformed.addPath(p,new DOMMatrix(child.m));}ctx.clip(transformed,'evenodd');continue;}
      this.clip(child,color,maskOnly);
    }
    if(activeMask)ctx.restore();ctx.restore();
  }
  private logo(c:Clip,color:Color):void{
    if(c.id===1241)drawWordmark(this.ctx,c.frame===2,value=>rgba(value,color));
  }
  draw():void{const ctx=this.ctx;ctx.setTransform(this.canvas.width/600,0,0,this.canvas.height/330,0,0);ctx.fillStyle=this.rt.data.bg;ctx.fillRect(0,0,600,330);this.clip(this.rt.root);
    if(this.showBoxes){ctx.lineWidth=.5;for(const c of this.rt.all())if(c.name==='k'||c.name==='ak'){const b=c.worldBounds();ctx.strokeStyle=c.name==='ak'?'#ff3344':'#44ff88';ctx.strokeRect(b[0],b[1],b[2]-b[0],b[3]-b[1]);}}
  }
  buttonAt(x:number,y:number):Clip|undefined{return this.rt.all().reverse().find(c=>{if(!this.rt.data.buttons[c.id]||!c.visible)return false;const b=c.worldBounds();return x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3];});}
}
