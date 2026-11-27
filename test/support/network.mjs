import {createHash} from 'node:crypto';
import {Connection} from '../../src/net/connection.ts';
import {canonical} from '../../src/net/lockstep.ts';
export class Network {
  time=0;wall=1900000000000;events=[];timers=new Map();clockId=0;sockets=new Map();pcs=new Map();pcId=0;packets=[];generations=[1,0,0];reservations=new Map();connections=[];locked=false;changes=0;lag=0;
  constructor(data){this.data=data;}
  task(fn,delay=0){this.events.push({at:this.time+delay,fn});}
  async flush(){for(let i=0;i<80;i++){await Promise.resolve();const ready=this.events.filter(v=>v.at<=this.time);this.events=this.events.filter(v=>v.at>this.time);for(const v of ready)v.fn();}await new Promise(r=>setImmediate(r));for(let i=0;i<20;i++){await Promise.resolve();const ready=this.events.filter(v=>v.at<=this.time);this.events=this.events.filter(v=>v.at>this.time);for(const v of ready)v.fn();}}
  async elapse(ms){this.time+=ms;for(const fn of this.timers.values())fn();await this.flush();}
  async settle(){for(let i=0;i<15;i++)await this.elapse(25);}
  create(overrides={}){
    const id=this.connections.length,net=this;let own=-1;
    const io={base:()=> 'http://127.0.0.1:8996',now:()=>net.time,wall:()=>net.wall+net.time,fetch:async(url,init)=>{
      if(init?.signal?.aborted)throw new DOMException('aborted','AbortError');
      const host=!url.includes('/join');own=host?0:[1,2].find(s=>!net.sockets.has(s)&&!net.reservations.has(s));if(own===undefined||net.locked)return {ok:false,status:409};if(!host)net.generations[own]++;net.reservations.set(own,id);return {ok:true,status:200,json:async()=>({room:'AABBCCDD',slot:own,generation:net.generations[own],ticket:String(own).repeat(64),expires:net.wall+15*60000})};
    },socket:()=>{
      const ws={readyState:0,onopen:null,onmessage:null,onerror:null,onclose:null,send(raw){net.server(own,raw);},close(){if(this.readyState===3)return;this.readyState=3;if(net.sockets.get(own)===this)net.sockets.delete(own);net.reservations.delete(own);net.task(()=>this.onclose?.({}));if(own===0||net.locked){for(const [s,other] of [...net.sockets]){net.deliverWS(s,{type:'ended'});other.readyState=3;net.task(()=>other.onclose?.({}));net.sockets.delete(s);}}else net.roster();}};
      net.sockets.set(own,ws);net.task(()=>{ws.readyState=1;ws.onopen?.({});net.deliverWS(own,{type:'joined',slot:own,generation:net.generations[own]});net.roster();});return ws;
    },peer:()=>new PC(net,own),seed:()=>42+id,hash:async state=>createHash('sha256').update(canonical(state)).digest('hex'),interval:fn=>{const key=++net.clockId;net.timers.set(key,fn);return key;},clearInterval:id=>net.timers.delete(id),...overrides};
    const connection=new Connection(()=>net.changes++,this.data,io);this.connections.push(connection);return connection;
  }
  deliverWS(s,value){this.task(()=>this.sockets.get(s)?.onmessage?.({data:JSON.stringify(value)}),this.lag);}
  roster(){const members=[...this.sockets.keys()].sort().map(slot=>({slot,generation:this.generations[slot]}));for(const s of this.sockets.keys())this.deliverWS(s,{type:'roster',members});}
  server(from,raw){const m=JSON.parse(raw);if(m.type==='lock'){const members=[...this.sockets.keys()].sort().map(slot=>({slot,generation:this.generations[slot]}));if(JSON.stringify(m.members)!==JSON.stringify(members)){this.deliverWS(from,{type:'lockRejected'});this.roster();return;}this.locked=true;this.deliverWS(from,{type:'locked',members:m.members});return;}if(m.generation!==this.generations[m.target])return;this.deliverWS(m.target,{type:m.type,from,generation:this.generations[from],payload:m.payload});}
  async lobby(count=3){for(let i=0;i<count;i++){const c=this.create();await c.open(i?'AABBCCDD':undefined);await this.settle();}await this.settle();return this.connections;}
  async start(){for(const c of this.connections)c.setReady(true);await this.settle();this.connections[0].requestStart();await this.settle();return this.connections;}
  async play(ticks=240){let loops=0;const target=Math.min(...this.connections.map(c=>c.session?.next??0))+ticks;while(this.connections.some(c=>c.alive&&c.session.next<target)&&loops++<ticks*20){for(const [i,c]of this.connections.entries())if(c.alive&&c.session.next<target)c.advance(c.session.next%20<2?16<<i&127:0);await this.elapse(42);}if(loops>=ticks*20)throw Error('network did not progress: '+JSON.stringify(this.connections.map(c=>c.diagnostics())));await this.settle();}
  dispose(){for(const c of this.connections)c.dispose();}
}
class Channel {
  readyState='connecting';bufferedAmount=0;ordered=true;maxRetransmits=null;maxPacketLifeTime=null;bufferedAmountLowThreshold=0;label;remote;onopen;onmessage;onclose;onerror;onbufferedamountlow;
  constructor(pc,label){this.pc=pc;this.label=label;}
  send(raw){if(this.readyState!=='open')throw Error('closed send');this.pc.net.packets.push({from:this.pc.owner,raw});if(this.pc.net.dropHello&&JSON.parse(raw).type==='hello'){this.pc.net.dropHello--;return;}const dest=this.remote;const order=Math.max(this.pc.net.time+this.pc.net.lag,(this.lastDue??-1)+.001);this.lastDue=order;this.pc.net.task(()=>{if(dest.readyState==='open')dest.onmessage?.({data:raw});},order-this.pc.net.time);}
  close(){if(this.readyState==='closed')return;this.readyState='closed';this.pc.net.task(()=>this.onclose?.({}));if(this.remote&&this.remote.readyState!=='closed'){this.remote.readyState='closed';this.pc.net.task(()=>this.remote.onclose?.({}));}}
}
class PC {
  connectionState='new';remoteDescription=null;localDescription=null;onicecandidate;onconnectionstatechange;ondatachannel;
  constructor(net,owner){this.net=net;this.owner=owner;this.id=++net.pcId;net.pcs.set(this.id,this);}
  createDataChannel(label){return this.local=new Channel(this,label);}
  async createOffer(){return {type:'offer',sdp:String(this.id)};}
  async createAnswer(){return {type:'answer',sdp:String(this.id)};}
  async setLocalDescription(v){this.localDescription=v;}
  async setRemoteDescription(v){this.remoteDescription=v;if(v.type==='offer')this.host=this.net.pcs.get(Number(v.sdp));else{const guest=this.net.pcs.get(Number(v.sdp));if(!this.local.remote){const other=new Channel(guest,this.local.label);this.local.remote=other;other.remote=this.local;this.local.readyState=other.readyState='open';this.net.task(()=>guest.ondatachannel?.({channel:other}));this.net.task(()=>this.local.onopen?.({}));this.net.task(()=>other.onopen?.({}));}this.connectionState=guest.connectionState='connected';this.net.task(()=>this.onconnectionstatechange?.({}));this.net.task(()=>guest.onconnectionstatechange?.({}));}}
  async addIceCandidate(){}
  close(){if(this.connectionState==='closed')return;this.connectionState='closed';this.local?.close();this.net.task(()=>this.onconnectionstatechange?.({}));}
  state(value){this.connectionState=value;this.onconnectionstatechange?.({});}
}
