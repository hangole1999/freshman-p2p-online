/** Three-player extension. Original action blocks are immutable; actor-local
 * root registers / world aliases are banked while enemies, HP/SP and stage stay shared.
 * Solo runtime never enables these hooks.
 */
import {Runtime,Clip,PASS,number} from './runtime.ts';
import type {GameData} from './types.ts';
const fields=new Set('Lf Rf Uf act akf at_idou cf combof count down graymode guard jp jpf kabetobi key1f key2f key3f muki playmode pm_combo pm_jp pm_spx scale shot_kyorix shot_teki spx tyakuti combocoun count2'.split(' '));
const aliases=new Set(['a','k','hpb1','nerai','toujou00','tettai00','tettai000']);
const keyMap=[[1,37],[2,39],[4,38],[8,40],[16,90],[32,88],[64,67]];
export class CoopRuntime extends Runtime {
  banks:Record<string,any>[]=[];context=0;ready=false;merged=false;inputs=[0,0,0];private previousInputs=[0,0,0];private bankClips:Map<string,Clip>[]=[new Map(),new Map(),new Map()];private forced=new Map<Clip,number>();private sharedTime?:Clip;private teamWorld?:Clip;
  readonly active:readonly number[];
  constructor(data:GameData,seed=0x12345678,active:readonly number[]=[0,1,2]){super(data,seed);this.active=[...active];this.start();
    this.readClip=(c,k)=>{
      if(!this.ready||this.merged)return PASS;
      if(c===this.root&&fields.has(k))return this.banks[this.context]?.[k];
      if(/^e\d+$/.test(c.name)&&k==='akcoun')return c.vars.__actorHitCounts?.[this.context]??0;
      if(/^e\d+$/.test(c.name)&&k==='akcoun11')return c.vars.__actorDamageCounts?.[this.context]??0;
      if(c===this.root&&k==='yarare')return (...args:any[])=>{const saved=this.context;try{for(let i=0;i<3;i++){const a=this.bankClips[i].get('a');if(!a||a.dead)continue;this.context=i;this.invoke(this.root.vars.yarare,this.root,args);}}finally{this.context=saved;}};
      if(c.parent===this.root&&c.name==='s0'&&aliases.has(k)){const clip=this.bankClips[this.context].get(k);return clip?clip.dead?undefined:clip:this.context===0?PASS:undefined;}
      return PASS;
    };
    this.writeClip=(c,k,v)=>{
      if(!this.ready||this.merged)return false;
      if(c===this.root&&fields.has(k)){this.banks[this.context][k]=v;return true;}
      if(/^e\d+$/.test(c.name)&&k==='akcoun'){(c.vars.__actorHitCounts??={})[this.context]=v;return true;}
      if(/^e\d+$/.test(c.name)&&k==='akcoun11'){if(v===0)c.vars.__actorDamageCounts={};else (c.vars.__actorDamageCounts??={})[this.context]=v;return true;}
      if(c===this.sharedTime&&k==='_xscale'&&this.context!==0)return true;
      return false;
    };
    this.beforeJob=c=>{this.context=this.actorOf(c);};this.afterJob=()=>{this.context=0;};
    this.beforeAttach=(parent,link,name,depth)=>{
      if(!this.ready||this.merged||parent!==this.root.get('s0')||!aliases.has(name))return;
      const slot=this.context;
      // Each actor owns a distinct stable depth range, including support clips.
      return slot?{name:`p${slot+1}_${name}`,depth:name==='a'?76+slot:name==='k'?72+slot:300+slot*100+depth}:undefined;
    };
    const originalCreate=this.create.bind(this);
    this.create=(id,parent,name,depth,events=[],init)=>{
      const slot=this.context;const c=originalCreate(id,parent,name,depth,events,init);
      if(this.ready&&!this.merged&&parent===this.root.get('s0')){
        for(const alias of aliases)if(name===(slot?`p${slot+1}_${alias}`:alias)){this.bankClips[slot].set(alias,c);this.forced.set(c,slot);}
        if(/^tobi/.test(name))this.forced.set(c,slot);
      }
      return c;
    };
    const key=this.globals.Key;key.isDown=(code:any)=>{
      if(!this.ready)return this.keys.has(number(code));
      let buttons=this.inputs[this.context];
      if(this.merged)buttons=this.robotButtons();
      // C is a finisher command in coop; solo still has original support/swap.
      if(!this.merged&&number(code)===67){if(this.context!==0||this.root.vars.bossf!==2&&this.root.vars.todome!==1)return false;buttons=this.inputs.reduce((a,b)=>a|b,0);}
      return keyMap.some(([bit,k])=>k===number(code)&&(buttons&bit)!==0);
    };
  }
  robotButtons():number{return (this.inputs[0]&7)|(this.inputs[this.active.includes(1)?1:0]&48)|(this.inputs[this.active.includes(2)?2:0]&72);}
  actorOf(c:Clip):number{
    if(!this.ready||this.merged)return 0;
    // Enemy shots have a target, not a hero owner. Re-evaluate it as they fly.
    let projectile:Clip|null=c;while(projectile?.parent&&projectile.parent!==this.root.get('s0'))projectile=projectile.parent;
    const hostile=!!projectile&&/^tobi/.test(projectile.name)&&number(projectile.vars.jiki)>0;
    if(!hostile)for(let p:Clip|null=c;p;p=p.parent){const slot=this.forced.get(p);if(slot!==undefined)return slot;}
    // A finishing cinematic belongs to the shared primary world, including boss child clips.
    if(this.root.vars.todome===1)return 0;
    // Enemy controllers target the nearest live hero for this complete action job.
    let p:Clip|null=c;while(p?.parent&&p.parent!==this.root.get('s0'))p=p.parent;
    if(p&&/^e\d|^tobi/.test(p.name)){
      let nearest=0,distance=Infinity;
      for(let i=0;i<3;i++){const a=this.bankClips[i].get('a');if(!a||a.dead)continue;const dx=a.m[4]-p.m[4],dy=a.m[5]-p.m[5],d=dx*dx+dy*dy;if(d<distance){distance=d;nearest=i;}}
      return nearest;
    }
    return 0;
  }
  initializeTeam():void{
    const world=this.root.get('s0') as Clip,primary=world?.get('a') as Clip;if(!primary||this.root.vars.HP<=0)return;
    this.banks=[0,1,2].map(slot=>{const bank=Object.create(null);for(const k of fields)bank[k]=this.root.vars[k];Object.assign(bank,{playmode:slot+1,pm_spx:[9,10,7][slot],pm_jp:[-20,-22,-19][slot],pm_combo:[3,4,2][slot],scale:100,combocoun:0,count2:0});return bank;});
    for(const alias of aliases){const c=world.get(alias);if(c instanceof Clip){this.bankClips[0].set(alias,c);this.forced.set(c,0);}}
    this.sharedTime=this.root.get('s1')?.get('timeb');this.teamWorld=world;this.ready=true;
    for(let i=1;i<3;i++){
      if(!this.active.includes(i))continue;this.context=i;
      const a=this.attach(world,`player${i+1}`,'a',76)!;a.m[4]=primary.m[4]+i*55;a.m[5]=300;
      const shadowId=this.bankClips[0].get('k')?.id;if(shadowId!==undefined){const shadow=this.create(shadowId,world,`p${i+1}_k`,72+i);shadow.m[4]=a.m[4];shadow.m[5]=300;}
      // Each player uses the exact original global-controller action stream.
      const controller=this.create(1357,this.root,`coopController${i}`,4000+i);this.forced.set(controller,i);
    }
    this.context=0;this.flush();
  }
  stepTeam(inputs:readonly number[]):void{
    this.inputs=inputs.map(v=>v&127);while(this.inputs.length<3)this.inputs.push(0);
    this.context=0;
    if(this.tick%120===0)for(const [clip] of this.forced)if(clip.dead)this.forced.delete(clip);
    // Polling controls and keyDown/keyUp cutscene handlers both receive input edges.
    for(let slot=0;slot<3;slot++)for(const [bit,code] of keyMap){if(!!(this.inputs[slot]&bit)!==!!(this.previousInputs[slot]&bit))this.key(code,!!(this.inputs[slot]&bit));}
    this.previousInputs=[...this.inputs];
    if(this.ready&&this.root.get('s0')!==this.teamWorld){for(const [c,slot] of this.forced)if(slot>0&&c.id===1357)this.remove(c);this.ready=false;this.merged=false;this.banks=[];this.bankClips=[new Map(),new Map(),new Map()];this.forced.clear();}
    super.step([]);
    if(!this.ready)this.initializeTeam();
    if(this.ready&&!this.merged){
      // Original finisher creates one shared robot; retain its cinematic and logic.
      const a=this.bankClips[0].get('a');if(a&&[this.data.exports.player4,this.data.exports.player6].includes(a.id))this.mergeRobot();
    }
  }
  mergeRobot():void{
    if(this.merged)return;this.context=0;
    for(const k of fields)this.root.vars[k]=this.banks[0][k];
    for(let i=1;i<3;i++)for(const c of this.bankClips[i].values())this.remove(c);
    for(const [clip,slot] of this.forced)if(slot>0&&clip.id===1357)this.remove(clip);
    this.merged=true;this.context=0;
  }
  override snapshot(){const base=super.snapshot();return {...base,coop:{active:[...this.active],ready:this.ready,merged:this.merged,inputs:[...this.inputs],previousInputs:[...this.previousInputs],aliases:this.bankClips.map(map=>[...map].map(([name,c])=>[name,c.uid,c.dead])),owners:[...this.forced].filter(([c])=>!c.dead).map(([c,slot])=>[c.uid,slot]).sort((a,b)=>a[0]-b[0]),banks:this.banks.map(b=>Object.fromEntries(Object.entries(b).filter(([,v])=>typeof v==='number'||typeof v==='boolean'||typeof v==='string')))}};}
}
