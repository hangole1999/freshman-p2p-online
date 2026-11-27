/** Native, restricted AVM1 action interpreter + MovieClip timeline model.
 * Executes the extracted instruction set. No eval, SWF player,
 * browser globals, network API or JS prototype lookup is exposed to action data.
 */
import {type GameData,type Placement,type Matrix,type Box,type Color,type SoundEvent,type EventBlock,identity,multiply,inverse,point,transformBox} from './types.ts';
type Value=any;
type Func={kind:'avm';block:number;params:string[];target:Clip;pool:string[]};
const object=()=>Object.create(null) as Record<string,Value>;
export const PASS=Symbol('no override');
export const settingKeys=['key1','key2','key3','keyU','keyD','keyL','keyR','soundf','effectf','scoref'] as const;
export type Settings=Partial<Record<typeof settingKeys[number],number>>;
const forbidden=new Set(['__proto__','prototype','constructor','caller','callee','arguments']);
const ownKey=(o:Record<string,Value>,k:string):string=>Object.hasOwn(o,k)?k:Object.keys(o).find(v=>v.toLowerCase()===k.toLowerCase())??k;
const methodNames='_root _level0 _parent this _x _y _xscale _yscale _rotation _alpha _visible _currentframe _totalframes _framesloaded _name _target _xmouse _ymouse _width _height getBytesLoaded getBytesTotal gotoAndStop gotoAndPlay play stop nextFrame prevFrame attachMovie removeMovieClip swapDepths getDepth hitTest getBounds localToGlobal globalToLocal'.split(' ');
const clipKeys=new Map(methodNames.map(k=>[k.toLowerCase(),k]));
const props=['_x','_y','_xscale','_yscale','_currentframe','_totalframes','_alpha','_visible','_width','_height','_rotation','_target','_framesloaded','_name','_droptarget','_url','_highquality','_focusrect','_soundbuftime','_quality','_xmouse','_ymouse'];
// SWF 6 numeric coercion treats undefined as 0; SWF 7 changed this to NaN.
export const number=(v:Value):number=>v===undefined?0:v!==null&&typeof v==='object'?Number(text(v)):Number(v);
const text=(v:Value):string=>v===undefined?'':v===null?'null':v instanceof Clip?v.path():Array.isArray(v)?v.map(text).join(','):typeof v==='object'?'[object Object]':String(v);
const equal=(a:Value,b:Value):boolean=>{if(a===b)return true;if(a==null&&b==null)return true;if(typeof a==='object'||typeof b==='object')return false;return a==b;};
export class Clip {
  vars=object();children=new Map<number,Clip>();m=identity();color:Color={};ratio=0;mask=0;alpha=100;visible=true;playing=true;frame=0;dead=false;uid=0;events:EventBlock[]=[];authored:Record<string,string>={};buttonState='up';
  rt:Runtime;id:number;parent:Clip|null;name:string;depth:number;
  constructor(rt:Runtime,id:number,parent:Clip|null,name:string,depth:number){Object.assign(this,{rt,id,parent,name,depth});this.rt=rt;this.id=id;this.parent=parent;this.name=name;this.depth=depth;this.uid=rt.serial++;}
  private axes='';private scaleX=1;private scaleY=1;private rotation=0;private skew=0;
  private decompose():void{const key=this.m.slice(0,4).join(',');if(key===this.axes)return;const [a,b,c,d]=this.m;this.scaleX=Math.hypot(a,b);this.scaleY=Math.hypot(c,d);this.rotation=Math.atan2(b,a);this.skew=Math.atan2(-c,d)-this.rotation;this.axes=key;}
  private rememberAxes(){this.axes=this.m.slice(0,4).join(',');}
  path():string{return this.parent?this.parent.path()+'.'+this.name:'_level0';}
  world():Matrix{return this.parent?multiply(this.parent.world(),this.m):this.m;}
  timeline(){return this.rt.data.timelines[this.id];}
  get(k:string):Value{
    k=clipKeys.get(k.toLowerCase())??ownKey(this.vars,k);
    if(forbidden.has(k))return undefined;
    const rt=this.rt;const override=rt.readClip(this,k);if(override!==PASS)return override;
    switch(k){
      case '_root':case '_level0':return rt.root;case '_parent':return this.parent;case 'this':return this;
      case '_x':return this.m[4];case '_y':return this.m[5];case '_xscale':this.decompose();return this.scaleX*100;case '_yscale':this.decompose();return this.scaleY*100;
      case '_rotation':this.decompose();return this.rotation*180/Math.PI;case '_alpha':return (this.color.mult?.[3]??256)/256*100;case '_visible':return this.visible;
      case '_currentframe':return this.frame;case '_totalframes':case '_framesloaded':return this.timeline()?.length??1;case '_name':return this.name;case '_target':return this.path();
      case '_xmouse':case '_ymouse':{const p=point(inverse(this.world()),rt.mouse[0],rt.mouse[1]);return p[k==='_xmouse'?0:1];}
      case '_width':case '_height':{const b=this.bounds();const w=transformBox(b,this.m);return k==='_width'?w[2]-w[0]:w[3]-w[1];}
      case 'getBytesLoaded':case 'getBytesTotal':return ()=>777898;
      case 'gotoAndStop':return (f:Value)=>this.goto(f,false);case 'gotoAndPlay':return (f:Value)=>this.goto(f,true);case 'play':return ()=>{this.playing=true;};case 'stop':return ()=>{this.playing=false;};
      case 'nextFrame':return ()=>this.goto(this.frame+1,false);case 'prevFrame':return ()=>this.goto(this.frame-1,false);
      case 'attachMovie':return (link:Value,n:Value,d:Value,init:Value)=>rt.attach(this,text(link),text(n),number(d),init);
      case 'removeMovieClip':return ()=>rt.remove(this);
      case 'swapDepths':return (d:Value)=>{const nd=d instanceof Clip?d.depth:number(d);if(!this.parent)return;const other=this.parent.children.get(nd);this.parent.children.delete(this.depth);if(other){other.depth=this.depth;this.parent.children.set(other.depth,other);}this.depth=nd;this.parent.children.set(nd,this);};
      case 'getDepth':return ()=>this.depth;
      case 'hitTest':return (other:Value,y?:Value)=>{if(other instanceof Clip){const a=this.worldBounds(),b=other.worldBounds();return a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];}const b=this.worldBounds();return number(other)>=b[0]&&number(other)<=b[2]&&number(y)>=b[1]&&number(y)<=b[3];};
      case 'getBounds':return (target:Value)=>{const b=transformBox(this.bounds(),multiply(target instanceof Clip?inverse(target.world()):identity(),this.world()));return {xMin:b[0],yMin:b[1],xMax:b[2],yMax:b[3]};};
      case 'localToGlobal':return (p:Value)=>{if(!p)return;[p.x,p.y]=point(this.world(),number(p.x),number(p.y));};
      case 'globalToLocal':return (p:Value)=>{if(!p)return;[p.x,p.y]=point(inverse(this.world()),number(p.x),number(p.y));};
    }
    if(Object.hasOwn(this.vars,k))return this.vars[k];
    for(const c of this.children.values())if(c.name.toLowerCase()===k.toLowerCase()&&!c.dead)return c;
    return undefined;
  }
  set(k:string,v:Value):void{
    k=clipKeys.get(k.toLowerCase())??ownKey(this.vars,k);
    if(forbidden.has(k))return;
    if(this.rt.writeClip(this,k,v))return;
    const n=number(v);
    // Script positions are stored as integer twips (1/20 px), toward zero.
    switch(k){case '_x':this.m[4]=Math.trunc(n*20)/20;return;case '_y':this.m[5]=Math.trunc(n*20)/20;return;
      case '_xscale':{this.decompose();this.scaleX=n/100;this.m[0]=Math.fround(Math.cos(this.rotation)*this.scaleX);this.m[1]=Math.fround(Math.sin(this.rotation)*this.scaleX);this.rememberAxes();return;}
      case '_yscale':{this.decompose();this.scaleY=n/100;const angle=this.rotation+this.skew;this.m[2]=Math.fround(-Math.sin(angle)*this.scaleY);this.m[3]=Math.fround(Math.cos(angle)*this.scaleY);this.rememberAxes();return;}
      case '_rotation':{if(!Number.isFinite(n))return;this.decompose();this.rotation=((n+180)%360+360)%360*Math.PI/180-Math.PI;const a=this.rotation,b=a+this.skew;this.m[0]=Math.fround(Math.cos(a)*this.scaleX);this.m[1]=Math.fround(Math.sin(a)*this.scaleX);this.m[2]=Math.fround(-Math.sin(b)*this.scaleY);this.m[3]=Math.fround(Math.cos(b)*this.scaleY);this.rememberAxes();return;}
      case '_alpha':{const mult=[...(this.color.mult??[256,256,256,256])];mult[3]=n/100*256;this.color={...this.color,mult};return;}case '_visible':this.visible=!!v;return;case '_name':this.name=text(v);return;
      case '_width':case '_height':{const old=number(this.get(k));this.set(k==='_width'?'_xscale':'_yscale',number(this.get(k==='_width'?'_xscale':'_yscale'))*(old?n/old:1));return;}
    }
    this.vars[k]=v;
  }
  goto(f:Value,playing:boolean):void{
    const tl=this.timeline();if(!tl)return;
    let n=typeof f==='string'&&!/^\d+$/.test(f)?tl.findIndex(v=>v.l.includes(f))+1:Math.floor(number(f));
    n=Math.max(1,Math.min(tl.length,n||1));this.playing=playing;
    // Display construction is immediate; frame actions run after the current block.
    if(n!==this.frame)this.rt.frame(this,n);
  }
  bounds():Box{
    const d=this.rt.data;const morph=d.morphs[this.id];let b=d.shapes[this.id]?.bounds??(morph?morph.bounds.map((v,i)=>v+(morph.endBounds[i]-v)*this.ratio/65535) as Box:undefined)??d.texts[this.id]?.bounds;
    if(b)return b;
    let out:Box=[Infinity,Infinity,-Infinity,-Infinity];
    for(const c of this.children.values()){const q=transformBox(c.bounds(),c.m);out=[Math.min(out[0],q[0]),Math.min(out[1],q[1]),Math.max(out[2],q[2]),Math.max(out[3],q[3])];}
    return Number.isFinite(out[0])?out:[0,0,0,0];
  }
  transformState(){this.decompose();return {scaleX:this.scaleX,scaleY:this.scaleY,rotation:this.rotation,skew:this.skew};}
  worldBounds():Box{return transformBox(this.bounds(),this.world());}
}
export class Runtime {
  root:Clip;serial=1;tick=0;rng:number;randomCalls=0;keys=new Set<number>();mouse:[number,number]=[0,0];lastKey=0;
  globals=object();queue:{c:Clip;b:number}[]=[];errors:string[]=[];traces:string[]=[];onSound:(id:number,event?:SoundEvent)=>void=(id,event)=>{if(this.pendingSounds.length<64)this.pendingSounds.push({id,event,tick:this.tick});};onStopSounds:()=>void=()=>{this.pendingSounds=[];};
  private pendingSounds:{id:number;event?:SoundEvent;tick:number}[]=[];
  connectAudio(play:(id:number,event:SoundEvent|undefined,tick:number)=>void,stop:(tick:number)=>void):void{
    this.onSound=(id,event)=>play(id,event,this.tick);this.onStopSounds=()=>stop(this.tick);
    const pending=this.pendingSounds;this.pendingSounds=[];for(const sound of pending)if(sound.tick===this.tick)play(sound.id,sound.event,sound.tick);
  }
  readClip:(c:Clip,k:string)=>Value=()=>PASS;writeClip:(c:Clip,k:string,v:Value)=>boolean=()=>false;beforeJob:(c:Clip)=>void=()=>{};afterJob:()=>void=()=>{};
  beforeAttach:(parent:Clip,link:string,name:string,depth:number)=>{name:string;depth:number}|undefined=()=>undefined;
  instructionCount=0;private functionsDepth=0;private budget=0;
  data:GameData;
  constructor(data:GameData,seed=0x12345678){this.data=data;
    this.rng=seed>>>0||1;this.root=new Clip(this,0,null,'',0);this.builtins();this.frame(this.root,1);this.flush();
  }
  random():number{let x=this.rng;x^=x<<13;x^=x>>>17;x^=x<<5;this.rng=x>>>0;this.randomCalls++;return this.rng/4294967296;}
  builtins():void{
    const math=object();for(const k of ['abs','floor','ceil','round','sqrt','sin','cos','tan','atan','atan2','min','max','pow'])math[k]=(...a:number[])=>(Math as any)[k](...a.map(number));math.PI=Math.PI;math.random=()=>this.random();
    Object.assign(this.globals,{Math:math,Key:{isDown:(k:Value)=>this.keys.has(number(k)),getCode:()=>this.lastKey,addListener:()=>{},removeListener:()=>{}},Stage:{width:600,height:330},_global:object(),_root:this.root,_level0:this.root,
      Object:()=>object(),Array:(...a:Value[])=>a.length===1&&typeof a[0]==='number'?Array(a[0]).fill(undefined):a,Number:number,String:Object.assign(text,{fromCharCode:(...a:number[])=>String.fromCharCode(...a)}),Boolean:(v:Value)=>!!v,parseInt:(s:Value,r?:Value)=>parseInt(text(s),r===undefined?10:number(r)),isNaN:(v:Value)=>isNaN(number(v)),getTimer:()=>this.tick*1000/24,random:(n:Value)=>Math.floor(this.random()*number(n)),trace:(v:Value)=>this.trace(text(v)),stopAllSounds:()=>this.onStopSounds(),Color:(target:Value)=>{
        const c=target instanceof Clip?target:this.resolve(text(target),this.root);
        return {setRGB:(rgb:Value)=>{if(c instanceof Clip)c.color={mult:[0,0,0,c.color.mult?.[3]??256],add:[(number(rgb)>>16)&255,(number(rgb)>>8)&255,number(rgb)&255,c.color.add?.[3]??0]};},setTransform:(v:Value)=>{if(c instanceof Clip)c.color={mult:['ra','ga','ba','aa'].map(k=>v?.[k]===undefined?256:number(v[k])*2.56),add:['rb','gb','bb','ab'].map(k=>number(v?.[k]))};}};
      }});
  }
  trace(s:string){if(this.traces.length<100)this.traces.push(s);}
  get(o:Value,k:Value):Value{
    const key=text(k);if(forbidden.has(key)||o==null)return undefined;
    if(o instanceof Clip)return o.get(key);
    if(Array.isArray(o)){if(key==='length')return o.length;if(key==='push')return (...v:Value[])=>o.push(...v);if(key==='pop')return ()=>o.pop();if(key==='join')return (s:Value)=>o.map(text).join(text(s));if(/^\d+$/.test(key))return o[Number(key)];return undefined;}
    if(typeof o==='string'){if(key==='length')return o.length;if(key==='charAt')return (i:Value)=>o.charAt(number(i));if(key==='substring')return (a:Value,b:Value)=>o.substring(number(a),b===undefined?undefined:number(b));}
    return Object.hasOwn(o,ownKey(o,key))?o[ownKey(o,key)]:undefined;
  }
  set(o:Value,k:Value,v:Value):void{const key=text(k);if(forbidden.has(key)||o==null)return;if(o instanceof Clip)o.set(key,v);else if(typeof o==='object')o[ownKey(o,key)]=v;}
  resolve(path:string,target:Clip,locals?:Record<string,Value>):Value{
    if(path==='')return target;
    const parts=path.replace(/:/g,'.').replace(/\//g,'.').split('.').filter(Boolean);let current:Value;const first=parts.shift()!;
    if(first==='this')current=locals?.this??target;
    else if(locals&&Object.hasOwn(locals,ownKey(locals,first)))current=locals[ownKey(locals,first)];
    else {current=target.get(first);if(current===undefined)current=this.get(this.globals,first);}
    for(const p of parts)current=this.get(current,p);return current;
  }
  setVariable(path:string,value:Value,target:Clip,locals:Record<string,Value>):void{
    const parts=path.replace(/:/g,'.').replace(/\//g,'.').split('.').filter(Boolean);const key=parts.pop()!;
    if(parts.length)this.set(this.resolve(parts.join('.'),target,locals),key,value);else if(Object.hasOwn(locals,ownKey(locals,key)))locals[ownKey(locals,key)]=value;else target.set(key,value);
  }
  invoke(fn:Value,self:Value,args:Value[]):Value{
    if(typeof fn==='function')return fn(...args);
    if(fn?.kind==='avm'){
      if(++this.functionsDepth>64)throw Error('AVM1 call depth');
      const f=fn as Func;const locals=object();locals.this=self??f.target;f.params.forEach((p,i)=>locals[p]=args[i]);
      try{return this.execute(f.block,f.target,locals,f.pool);}finally{this.functionsDepth--;}
    }
    return undefined;
  }
  execute(bid:number,initial:Clip,locals=initial.vars,initialPool:string[]=[]):Value{
    const code=this.data.blocks[bid];if(!code)throw Error('Missing block '+bid);
    const stack:Value[]=[];const regs:Value[]=[];let pool=initialPool;let target=initial;
    const positions=new Map(code.map((a,i)=>[a[0],i]));const pop=()=>stack.pop();const args=()=>{const n=number(pop());if(!Number.isInteger(n)||n<0||n>2048)throw Error('Argument budget');return Array.from({length:n},()=>pop());};
    for(let pc=0;pc<code.length;pc++){
      if(++this.budget>1500000)throw Error('AVM1 instruction budget');this.instructionCount++;
      const [offset,op,a]=code[pc];let x:Value,y:Value,z:Value;
      switch(op){
        case 'End':return undefined;
        case 'ConstantPool':pool=a;break;
        case 'Push':for(const [kind,v] of a)stack.push(kind==='str'||kind==='num'||kind==='bool'?v:kind==='const'?pool[v]:kind==='reg'?regs[v]:kind==='null'?null:undefined);break;
        case 'Pop':pop();break;case 'PushDuplicate':stack.push(stack.at(-1));break;case 'StackSwap':x=pop();y=pop();stack.push(x,y);break;
        case 'GetVariable':stack.push(this.resolve(text(pop()),target,locals));break;
        case 'SetVariable':x=pop();this.setVariable(text(pop()),x,target,locals);break;
        case 'DefineLocal':x=pop();locals[text(pop())]=x;break;case 'DefineLocal2':locals[text(pop())]=undefined;break;
        case 'GetMember':x=pop();stack.push(this.get(pop(),x));break;case 'SetMember':x=pop();y=pop();this.set(pop(),y,x);break;
        case 'GetProperty':x=number(pop());y=pop();stack.push(this.get(y instanceof Clip?y:this.resolve(text(y),target,locals),props[x]));break;
        case 'SetProperty':x=pop();y=number(pop());z=pop();this.set(z instanceof Clip?z:this.resolve(text(z),target,locals),props[y],x);break;
        case 'Add2':x=pop();y=pop();stack.push(typeof x==='string'||typeof y==='string'?text(y)+text(x):number(y)+number(x));break;
        case 'StringAdd':x=pop();stack.push(text(pop())+text(x));break;
        case 'Add':x=number(pop());stack.push(number(pop())+x);break;case 'Subtract':x=number(pop());stack.push(number(pop())-x);break;case 'Multiply':x=number(pop());stack.push(number(pop())*x);break;case 'Divide':x=number(pop());stack.push(number(pop())/x);break;case 'Modulo':x=number(pop());stack.push(number(pop())%x);break;
        case 'Increment':stack.push(number(pop())+1);break;case 'Decrement':stack.push(number(pop())-1);break;
        case 'Not':stack.push(!pop());break;case 'And':x=pop();stack.push(!!pop()&&!!x);break;case 'Or':x=pop();stack.push(!!pop()||!!x);break;
        case 'Equals':case 'Equals2':x=pop();stack.push(equal(pop(),x));break;case 'StrictEquals':x=pop();stack.push(pop()===x);break;
        case 'Less':case 'Less2':x=pop();y=pop();stack.push(typeof x==='string'&&typeof y==='string'?y<x:number(y)<number(x));break;
        case 'Greater':x=pop();y=pop();stack.push(typeof x==='string'&&typeof y==='string'?y>x:number(y)>number(x));break;
        case 'ToNumber':stack.push(number(pop()));break;case 'ToInteger':stack.push(Math.trunc(number(pop())));break;case 'ToString':stack.push(text(pop()));break;
        case 'BitAnd':x=number(pop());stack.push(number(pop())&x);break;case 'BitOr':x=number(pop());stack.push(number(pop())|x);break;
        case 'StoreRegister':regs[a[0]]=stack.at(-1);break;
        case 'Jump':case 'If':if(op==='Jump'||!!pop()){const p=positions.get(a[0]);if(p===undefined)throw Error(`Invalid branch ${bid}:${offset} -> ${a[0]}`);pc=p-1;}break;
        case 'DefineFunction':{const fn:Func={kind:'avm',block:a[2],params:a[1],target,pool};if(a[0])target.set(a[0],fn);else stack.push(fn);break;}
        case 'CallMethod':{const name=pop(),receiver=pop(),argv=args();stack.push(this.invoke(name==null||name===''?receiver:this.get(receiver,name),receiver,argv));break;}
        case 'CallFunction':{const name=text(pop()),argv=args();stack.push(this.invoke(this.resolve(name,target,locals),target,argv));break;}
        case 'NewObject':{const name=text(pop()),argv=args();stack.push(this.invoke(this.resolve(name,target,locals),undefined,argv));break;}
        case 'InitObject':{const n=number(pop());if(!Number.isInteger(n)||n<0||n>2048)throw Error('Object budget');const v=object();for(let i=0;i<n;i++){x=pop();this.set(v,pop(),x);}stack.push(v);break;}
        case 'InitArray':stack.push(args());break;
        case 'Return':return pop();
        case 'GotoFrame':target.goto(a[0]+1,target.playing);break;case 'GoToLabel':target.goto(a[0],target.playing);break;
        case 'GotoFrame2':target.goto(typeof stack.at(-1)==='number'?number(pop())+(a[1]||0):pop(),!!(a[0]&1));break;
        case 'Play':target.playing=true;break;case 'Stop':target.playing=false;break;case 'NextFrame':target.goto(target.frame+1,false);break;case 'PreviousFrame':target.goto(target.frame-1,false);break;
        case 'StopSounds':this.onStopSounds();break;
        case 'RemoveSprite':{const c=pop();const clip=c instanceof Clip?c:this.resolve(text(c),target,locals);if(clip instanceof Clip)this.remove(clip);break;}
        case 'SetTarget':target=this.resolve(a[0],initial,locals)??initial;break;case 'SetTarget2':target=this.resolve(text(pop()),initial,locals)??initial;break;
        case 'RandomNumber':stack.push(Math.floor(this.random()*number(pop())));break;case 'GetTime':stack.push(this.tick*1000/24);break;case 'Trace':this.trace(text(pop()));break;
        case 'TypeOf':{x=pop();stack.push(x instanceof Clip?'movieclip':x===null?'null':typeof x);break;}
        default:throw Error(`Unsupported action ${op} in block ${bid}`);
      }
    }
  }
  create(id:number,parent:Clip,name:string,depth:number,events:EventBlock[]=[],init?:Value):Clip{
    const previous=parent.children.get(depth);if(previous)this.remove(previous);
    const clip=new Clip(this,id,parent,name,depth);parent.children.set(depth,clip);clip.events=events;
    if(init&&typeof init==='object')for(const k of Object.keys(init))clip.set(k,init[k]);
    if(clip.timeline())this.frame(clip,1);
    else if(this.data.buttons[id]){
      for(const p of this.data.buttons[id].p.filter(p=>p.states.includes('up'))){const ch=this.create(p.id!,clip,'instance'+this.serial,p.d);this.place(ch,p);}
    }
    for(const e of events)if(e.on.includes('load')||e.on.includes('initialize'))this.queue.push({c:clip,b:e.b});
    return clip;
  }
  attach(parent:Clip,link:string,name:string,depth:number,init?:Value):Clip|undefined{
    const mapped=this.beforeAttach(parent,link,name,depth);if(mapped){name=mapped.name;depth=mapped.depth;}
    const id=this.data.exports[link];if(id===undefined){this.trace('Unknown linkage '+link);return;}
    const old=parent.children.get(depth);if(old)this.remove(old);
    return this.create(id,parent,name,depth,[],init);
  }
  place(c:Clip,p:Placement):void{
    for(const k of ['m','c','r','mask'] as const){const value=p[k];if(value===undefined)continue;const s=JSON.stringify(value);if(c.authored[k]===s)continue;c.authored[k]=s;
      if(k==='m')c.m=[...p.m!];else if(k==='c')c.color=p.c!;else if(k==='r')c.ratio=p.r!;else c.mask=p.mask!;
    }
  }
  frame(c:Clip,n:number):void{
    const f=c.timeline()?.[n-1];if(!f)return;c.frame=n;
    const keep=new Set(f.p.map(p=>p.d));for(const [d,ch] of c.children)if(ch.vars.__timeline&&!keep.has(d))this.remove(ch);
    for(const p of f.p){let ch=c.children.get(p.d);if(ch&&ch.vars.__timeline&&(ch.vars.__placement!==p.u||ch.id!==p.id)){this.remove(ch);ch=undefined;}
      if(!ch&&p.id!==undefined){ch=this.create(p.id,c,p.n??'instance'+this.serial,p.d,p.events);ch.vars.__timeline=true;ch.vars.__placement=p.u;}
      if(ch)this.place(ch,p);
    }
    for(const b of f.a)this.queue.push({c,b});if(f.soundEvents)for(const event of f.soundEvents)this.onSound(event.id,event);else for(const id of f.s)this.onSound(id);
  }
  remove(c:Clip):void{if(c===this.root||c.dead)return;for(const ch of [...c.children.values()])this.remove(ch);c.dead=true;if(c.parent?.children.get(c.depth)===c)c.parent.children.delete(c.depth);}
  all():Clip[]{const out:Clip[]=[];const walk=(c:Clip)=>{out.push(c);for(const ch of [...c.children.values()].sort((a,b)=>a.depth-b.depth))walk(ch);};walk(this.root);return out;}
  executionClips():Clip[]{return this.all().sort((a,b)=>b.uid-a.uid);}
  flush():void{
    this.budget=0;let jobs=0;
    while(this.queue.length){if(++jobs>20000)throw Error('Timeline action budget');const job=this.queue.shift()!;if(job.c.dead)continue;try{this.beforeJob(job.c);this.execute(job.b,job.c);this.afterJob();}catch(e){const message=`tick ${this.tick}, ${job.c.path()}, block ${job.b}: ${String(e)}`;if(!this.errors.includes(message)&&this.errors.length<20)this.errors.push(message);throw Error(message);}}
  }
  step(keys:Iterable<number>=this.keys):void{
    const nextKeys=new Set(keys);const changes=[...[...nextKeys].filter(k=>!this.keys.has(k)).map(k=>[k,true] as const),...[...this.keys].filter(k=>!nextKeys.has(k)).map(k=>[k,false] as const)];
    for(const [k,down] of changes)this.key(k,down);this.keys=nextKeys;this.tick++;
    // AVM1 runs newest-created clips first, independently of drawing depth.
    // Queue each clip's event followed by its timeline actions, then drain.
    for(const c of this.executionClips()){
      if(c.dead)continue;
      for(const e of c.events)if(e.on.includes('enterFrame'))this.queue.push({c,b:e.b});
      if(c.playing&&c.timeline()){const length=c.timeline()!.length;if(length>1)this.frame(c,c.frame%length+1);}
    }
    this.flush();
  }
  /** Start at original title (frame 7) after loading definitions/init frame 3. */
  boot():void{this.root.goto(3,true);this.flush();this.root.goto(7,false);this.flush();}
  settings():Settings{return Object.fromEntries(settingKeys.map(k=>[k,this.root.get(k)]).filter(([,v])=>typeof v==='number'&&Number.isFinite(v)));}
  applySettings(settings:Settings):void{
    const keys:readonly string[]=['key1','key2','key3','keyU','keyD','keyL','keyR'];
    for(const key of settingKeys){const v=settings[key];if(v===undefined||!Number.isInteger(v)||v<0||v>255)continue;this.root.set(key,v);const index=keys.indexOf(key);if(index>=0)this.root.set('textk'+index,this.invoke(this.root.get('keycode0'),this.root,[v]));}
  }
  start(stage=1,mode=1,settings:Settings={}):void{this.boot();this.root.set('stage',stage);this.root.set('allplay',stage<100?1:0);this.root.set('playmode',mode);this.root.set('soundf',1);this.applySettings(settings);this.root.goto(15,false);this.flush();}
  key(code:number,down:boolean):void{if(down)this.keys.add(code);else this.keys.delete(code);this.lastKey=code;for(const c of this.executionClips()){for(const e of c.events)if(e.on.includes(down?'keyDown':'keyUp'))this.queue.push({c,b:e.b});}this.flush();}
  release(button:Clip):void{for(const e of this.data.buttons[button.id]?.a??[])if(e.on.includes('release'))this.queue.push({c:button.parent??this.root,b:e.b});this.flush();}
  snapshot(){
    const value=(v:Value,depth=0):Value=>{
      if(v===undefined)return {type:'undefined'};if(v===null||typeof v==='boolean'||typeof v==='string')return v;
      if(typeof v==='number')return Number.isFinite(v)?Object.is(v,-0)?{type:'negative-zero'}:v:{type:'number',value:String(v)};
      if(v instanceof Clip)return {type:'clip',uid:v.uid};if(typeof v==='function')return {type:'builtin'};
      if(v?.kind==='avm')return {type:'avm',block:v.block,target:v.target.uid,params:v.params,pool:v.pool};
      if(depth>12)throw Error('State nesting budget');if(Array.isArray(v))return v.map(x=>value(x,depth+1));
      return Object.fromEntries(Object.keys(v).sort().map(k=>[k,value(v[k],depth+1)]));
    };
    return {tick:this.tick,serial:this.serial,rng:this.rng,randomCalls:this.randomCalls,root:{stage:value(this.root.get('stage')),HP:value(this.root.get('HP')),sp:value(this.root.get('sp')),timeline:value(this.root.get('timeline')),act:value(this.root.get('act')),playmode:value(this.root.get('playmode')),score:value(this.root.get('score'))},clips:this.all().map(c=>({id:c.id,uid:c.uid,name:c.path(),frame:c.frame,m:[...c.m],transform:c.transformState(),color:value(c.color),ratio:c.ratio,mask:c.mask,alpha:c.alpha,visible:c.visible,playing:c.playing,authored:{...c.authored},vars:value(c.vars)}))};
  }
}
