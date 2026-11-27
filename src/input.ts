/** One physical source may release without releasing another source's hold. */
export class InputSources {
  private sources=new Map<string,{slot:number;code:number}>();
  private edge:(slot:number,code:number,down:boolean)=>void;
  constructor(edge:(slot:number,code:number,down:boolean)=>void){this.edge=edge;}
  set(source:string,slot:number,code:number,down:boolean):void{
    const old=this.sources.get(source);
    if(old){if(down&&old.slot===slot&&old.code===code)return;this.sources.delete(source);if(!this.has(old.slot,old.code))this.edge(old.slot,old.code,false);}
    if(down){const held=this.has(slot,code);this.sources.set(source,{slot,code});if(!held)this.edge(slot,code,true);}
  }
  private has(slot:number,code:number){return [...this.sources.values()].some(v=>v.slot===slot&&v.code===code);}
  clear():void{const held=[...this.sources.values()];this.sources.clear();const seen=new Set<string>();for(const {slot,code} of held){const key=slot+':'+code;if(!seen.has(key)){seen.add(key);this.edge(slot,code,false);}}}
}
export const shortcut=(event:{metaKey:boolean;ctrlKey:boolean;altKey:boolean})=>event.metaKey||event.ctrlKey||event.altKey;
export const controlKeys=['keyL','keyR','keyU','keyD','key1','key2','key3'] as const;
export const controlNames=['왼쪽','오른쪽','점프','아래','공격','필살','원호·결정타'];
export function keyLabel(code:number):string{return ({13:'Enter',32:'Space',37:'←',38:'↑',39:'→',40:'↓',188:',',190:'.',191:'/'} as Record<number,string>)[code]??(code>=48&&code<=90?String.fromCharCode(code):'키 '+code);}
