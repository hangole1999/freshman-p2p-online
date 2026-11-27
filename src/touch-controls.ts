/** Relative pad coordinates: a neutral center and independent axes allow diagonals. */
export function directionMask(x:number,y:number):number{
 if(!Number.isFinite(x)||!Number.isFinite(y))return 0;
 const dx=x-.5,dy=y-.5;let mask=0;
 if(dx<-.18)mask|=1;if(dx>.18)mask|=2;if(dy<-.18)mask|=4;if(dy>.18)mask|=8;return mask;
}
/** Each finger owns its edges; releasing one never cancels another finger/key. */
export class TouchHolds {
 private holds=new Map<string,number>();
 private edge:(source:string,index:number,down:boolean)=>void;
 constructor(edge:(source:string,index:number,down:boolean)=>void){this.edge=edge;}
 set(source:string,mask:number){const before=this.holds.get(source)??0;mask&=127;for(let i=0;i<7;i++)if((before&(1<<i))!==(mask&(1<<i)))this.edge(source+':'+i,i,!!(mask&(1<<i)));if(mask)this.holds.set(source,mask);else this.holds.delete(source);}
 clear(){for(const source of [...this.holds.keys()])this.set(source,0);}
 get mask(){let result=0;for(const mask of this.holds.values())result|=mask;return result;}
}
export function bindTouchControls(root:HTMLElement,enabled:()=>boolean,prepare:()=>void,edge:(source:string,index:number,down:boolean)=>void){
 const pad=root.querySelector<HTMLElement>('.dpad')!,buttons=[...root.querySelectorAll<HTMLButtonElement>('[data-code]')],codes=[37,39,38,40,90,88,67];
 const render=()=>{for(const button of buttons)button.dataset.held=String(!!(holds.mask&(1<<codes.indexOf(Number(button.dataset.code)))));};
 const holds=new TouchHolds((source,index,down)=>edge(source,index,down));const pointers=new Map<number,HTMLElement>();
 const update=(source:string,mask:number)=>{holds.set(source,mask);render();};
 const at=(e:PointerEvent)=>{const b=pad.getBoundingClientRect();return directionMask((e.clientX-b.left)/b.width,(e.clientY-b.top)/b.height);};
 const start=(target:HTMLElement,e:PointerEvent,mask:number)=>{if(e.button!==0||!enabled()||buttons.every(b=>b.disabled))return;e.preventDefault();prepare();pointers.set(e.pointerId,target);target.setPointerCapture(e.pointerId);update('touch:'+e.pointerId,mask);};
 pad.addEventListener('pointerdown',e=>start(pad,e,at(e)));
 pad.addEventListener('pointermove',e=>{if(pointers.get(e.pointerId)!==pad)return;e.preventDefault();update('touch:'+e.pointerId,enabled()?at(e):0);});
 for(const button of buttons.filter(b=>!pad.contains(b)))button.addEventListener('pointerdown',e=>start(button,e,1<<codes.indexOf(Number(button.dataset.code))));
 for(const target of [pad,...buttons.filter(b=>!pad.contains(b))]){
  for(const event of ['pointerup','pointercancel','lostpointercapture'])target.addEventListener(event,e=>{const id=(e as PointerEvent).pointerId;if(!pointers.has(id))return;pointers.delete(id);update('touch:'+id,0);});
 }
 for(const button of buttons){const source='touch-key:'+button.dataset.code,index=codes.indexOf(Number(button.dataset.code));button.addEventListener('keydown',e=>{if(!['Enter',' '].includes(e.key)||!enabled()||button.disabled)return;e.preventDefault();update(source,1<<index);});button.addEventListener('keyup',e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();update(source,0);}});button.addEventListener('blur',()=>update(source,0));}
 root.addEventListener('contextmenu',e=>e.preventDefault());
 return {clear(){holds.clear();for(const [id,target]of pointers){if(target.hasPointerCapture(id))target.releasePointerCapture(id);}pointers.clear();render();}};
}
