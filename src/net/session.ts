/** Pure, bounded multiplayer helpers shared by the browser and regression tests. */
export const TICK_MS=1000/24,MIN_DELAY=2,MAX_DELAY=8,HASH_INTERVAL=120,BUFFER_LIMIT=16384;
export function chooseDelay(rtts:readonly number[]):number{
  if(!rtts.length||rtts.some(v=>!Number.isFinite(v)||v<0))return 4;
  return Math.max(MIN_DELAY,Math.min(MAX_DELAY,Math.ceil((Math.max(...rtts)+30)/TICK_MS)));
}
export class InputLatch {
  held=0;private pressed=0;
  update(buttons:number):void{if(!Number.isInteger(buttons)||buttons<0||buttons>127)throw Error('input mask');this.pressed|=buttons&~this.held;this.held=buttons;}
  peek():number{return this.held|this.pressed;}
  commit():void{this.pressed=0;}
  clear():void{this.held=0;this.pressed=0;}
}
/** Peer ownership is retained per checkpoint; identical retries are idempotent. */
export class HashLedger {
  private rows=new Map<number,Map<number,string>>();private local=new Map<number,string>();
  accept(tick:number,slot:number,hash:string):void{
    const row=this.rows.get(tick)??new Map<number,string>(),old=row.get(slot);
    if(old!==undefined&&old!==hash)throw Error('conflicting peer hash');
    if(this.local.has(tick)&&this.local.get(tick)!==hash)throw Error('state mismatch');
    row.set(slot,hash);this.rows.set(tick,row);
  }
  record(tick:number,hash:string):void{if([...this.rows.get(tick)?.values()??[]].some(v=>v!==hash))throw Error('state mismatch');this.local.set(tick,hash);}
  confirmed(tick:number,peers=2):string|undefined{return (this.rows.get(tick)?.size??0)===peers?this.local.get(tick):undefined;}
  prune(next:number):void{for(const map of [this.rows,this.local])for(const tick of map.keys())if(tick<next-240)map.delete(tick);}
  clear():void{this.rows.clear();this.local.clear();}
}
export const exact=(v:Record<string,unknown>,keys:string)=>Object.keys(v).sort().join(',')===keys.split(',').sort().join(',');
export const slot=(v:unknown):v is number=>Number.isInteger(v)&&Number(v)>=0&&Number(v)<3;
export const hex=(v:unknown,length:number):v is string=>typeof v==='string'&&new RegExp('^[a-f0-9]{'+length+'}$').test(v);

export function players(value:unknown):value is number[]{return Array.isArray(value)&&value.length>=1&&value.length<=3&&value[0]===0&&value.every((v,i)=>slot(v)&&(i===0||v>value[i-1]));}
