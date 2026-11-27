import {chatText} from './chat.ts';
import {PROTOCOL} from '../src/net/protocol.ts';
/** `away[slot]`: until when a seat whose socket dropped is kept (0 = not away). */
type Meta={expires:number;tickets:(string|null)[];reserved:number[];generations:number[];locked:boolean;away?:number[]};
type Attachment={slot:number;generation:number;minute:number;count:number;chatSeq?:number;chatWindow?:number;relaySecond?:number;relayCount?:number;chatCount?:number;bye?:boolean;away?:boolean;replaced?:boolean};
/** Keep a seat reserved while a phone briefly switches to another app. */
const RECONNECT_GRACE_MS=180_000;
const awayUntil=(meta:Meta,slot:number)=>meta.away?.[slot]??0;
const ticket=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
const reply=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
/** Slots may be reused only in the lobby. Every occupant has a new generation;
 * a delayed signal or close from a previous occupant cannot affect a replacement. */
export class CoopRoom {
  private state:DurableObjectState;
  constructor(state:DurableObjectState){this.state=state;}
  private attachment(ws:WebSocket){return ws.deserializeAttachment() as Attachment;}
  private active(except?:WebSocket){return this.state.getWebSockets().filter(ws=>ws!==except&&ws.readyState===WebSocket.OPEN&&!this.attachment(ws).replaced);}
  private send(ws:WebSocket,value:unknown){try{ws.send(JSON.stringify(value));}catch{}}
  private publishIdentities(peers=this.active()){const players=peers.map(ws=>{const {slot}=this.attachment(ws);return {id:String(slot),name:String(slot+1)+'P',displayName:'[guest] '+String(slot+1)+'P'};});for(const peer of peers)this.send(peer,{type:'player-identities',players});}
  /** Seats briefly away stay listed (flagged) so friends keep their links and wait. */
  private roster(except?:WebSocket,meta?:Meta){const peers=this.active(except),members:{slot:number;generation:number;away?:boolean}[]=peers.map(ws=>{const a=this.attachment(ws);return a.away?{slot:a.slot,generation:a.generation,away:true}:{slot:a.slot,generation:a.generation};});
    if(meta)for(const s of [0,1,2])if(awayUntil(meta,s)>Date.now()&&meta.generations[s]&&!members.some(m=>m.slot===s))members.push({slot:s,generation:meta.generations[s],away:true});
    members.sort((a,b)=>a.slot-b.slot);this.publishIdentities(peers);for(const ws of peers)this.send(ws,{type:'roster',members});}
  async fetch(request:Request):Promise<Response>{return this.state.blockConcurrencyWhile(()=>this.handle(request));}
  private async handle(request:Request):Promise<Response>{
    const path=new URL(request.url).pathname;let meta=await this.state.storage.get<Meta>('meta');
    if(path==='/init'){
      if(meta)return reply({error:'room_exists'},409);meta={expires:Date.now()+15*60000,tickets:[ticket(),null,null],reserved:[Date.now(),0,0],generations:[1,0,0],locked:false};await this.state.storage.put('meta',meta);await this.state.storage.setAlarm(meta.expires);return reply({slot:0,ticket:meta.tickets[0],generation:1,expires:meta.expires});
    }
    if(!meta||Date.now()>=meta.expires)return reply({error:'room_expired'},410);
    // Historical rooms cannot be joined with a different wire contract.
    if(!meta.generations)return reply({error:'room_expired'},410);
    if(path==='/join'){
      if(meta.locked)return reply({error:'game_started'},409);
      if(!this.active().some(ws=>this.attachment(ws).slot===0)&&awayUntil(meta,0)<=Date.now())return reply({error:'host_unavailable'},409);
      const occupied=[...this.active().map(ws=>this.attachment(ws).slot),...[0,1,2].filter(n=>awayUntil(meta!,n)>Date.now())],s=[1,2].find(n=>!occupied.includes(n)&&(!meta!.tickets[n]||Date.now()-meta!.reserved[n]>30000));if(s===undefined)return reply({error:'room_full'},409);
      meta.tickets[s]=ticket();meta.reserved[s]=Date.now();meta.generations[s]++;await this.state.storage.put('meta',meta);this.roster(undefined,meta);return reply({slot:s,ticket:meta.tickets[s],generation:meta.generations[s],expires:meta.expires});
    }
    if(path!=='/ws'||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return reply({error:'websocket_required'},426);
    const protocols=(request.headers.get('Sec-WebSocket-Protocol')||'').split(',').map(v=>v.trim()),auth=protocols.find(v=>/^auth\.[a-f0-9]{64}$/.test(v)),s=meta.tickets.findIndex(t=>t&&auth==='auth.'+t);
    // The same ticket coming back (after an app switch) resumes its seat, even after the start.
    const returning=awayUntil(meta,s)>Date.now()||this.active().some(ws=>this.attachment(ws).slot===s);
    if((meta.locked&&!returning)||!protocols.includes(PROTOCOL)||s<0)return reply({error:'authentication_failed'},403);
    for(const old of this.active()){const b=this.attachment(old);if(b.slot!==s)continue;b.replaced=true;old.serializeAttachment(b);try{old.close(4001,'resumed');}catch{}}
    if(meta.away)meta.away[s]=0;await this.state.storage.put('meta',meta);
    const pair=new WebSocketPair();pair[1].serializeAttachment({slot:s,generation:meta.generations[s],minute:Math.floor(Date.now()/60000),count:0});this.state.acceptWebSocket(pair[1]);this.send(pair[1],{type:'joined',slot:s,generation:meta.generations[s]});this.roster(undefined,meta);return new Response(null,{status:101,webSocket:pair[0],headers:{'Sec-WebSocket-Protocol':PROTOCOL}});
  }
  async webSocketMessage(ws:WebSocket,message:string|ArrayBuffer):Promise<void>{
    // Serialize lock/join/close/storage changes, including across DO hibernation.
    return this.state.blockConcurrencyWhile(async()=>{
      if(typeof message!=='string'||new TextEncoder().encode(message).length>32768){ws.close(1009,'message_limit');return;}
      const a=this.attachment(ws),minute=Math.floor(Date.now()/60000);
      const meta=await this.state.storage.get<Meta>('meta');if(!meta||Date.now()>=meta.expires||!meta.generations||meta.generations[a.slot]!==a.generation){ws.close(1008,'expired_identity');return;}
      let value:Record<string,unknown>;try{value=JSON.parse(message);}catch{ws.close(1008,'invalid_message');return;}
      if(!value||typeof value!=='object'||Array.isArray(value)){ws.close(1008,'invalid_message');return;}
      if(value.type==='relay'){
        const second=Math.floor(Date.now()/1000);if(a.relaySecond!==second){a.relaySecond=second;a.relayCount=0;}a.relayCount=(a.relayCount??0)+1;ws.serializeAttachment(a);
        if(a.relayCount>600){ws.close(1008,'relay_rate');return;}
        if(Object.keys(value).sort().join(',')!=='generation,payload,target,type'||!Number.isInteger(value.target)||Number(value.target)<0||Number(value.target)>2||value.target===a.slot||(a.slot!==0&&value.target!==0)||!Number.isSafeInteger(value.generation)||!value.payload||typeof value.payload!=='object'||JSON.stringify(value.payload).length>2048||!['hello','helloAck','ping','pong','lobby','ready','prepare','prepared','commit','leave','input','hash','pause'].includes(String((value.payload as Record<string,unknown>).type))){ws.close(1008,'invalid_relay');return;}
        const target=this.active().find(peer=>{const b=this.attachment(peer);return b.slot===value.target&&b.generation===value.generation;});if(target)this.send(target,{type:'relay',from:a.slot,generation:a.generation,payload:value.payload});return;
      }
      if(value.type==='chat'){
        const seq=value.seq;
        const reject=(code:string)=>this.send(ws,{type:'chatRejected',seq:Number.isSafeInteger(seq)?seq:0,code});
        if(Object.keys(value).sort().join(',')!=='seq,text,type'||!Number.isSafeInteger(seq)||Number(seq)<1||Number(seq)>1e9){reject('invalid');return;}
        const now=Date.now();if(!a.chatWindow||now-a.chatWindow>=5000){a.chatWindow=now;a.chatCount=0;}
        if((a.chatCount??0)>=4){reject('rate');return;}a.chatCount=(a.chatCount??0)+1;
        if(Number(seq)<=(a.chatSeq??0)){ws.serializeAttachment(a);reject('duplicate');return;}
        a.chatSeq=Number(seq);ws.serializeAttachment(a);
        const text=chatText(value.text);if(text===null){reject('invalid');return;}
        const packet={type:'chat',slot:a.slot,generation:a.generation,seq,text};
        for(const peer of this.active())this.send(peer,packet);return;
      }
      if(a.minute!==minute){a.minute=minute;a.count=0;}if(++a.count>240){ws.close(1008,'rate_limit');return;}ws.serializeAttachment(a);
      if(value.type==='bye'){a.bye=true;ws.serializeAttachment(a);return;} // Leaving on purpose: no reconnect grace.
      if(value.type==='away'){if(Object.keys(value).sort().join(',')!=='away,type'||typeof value.away!=='boolean')return;a.away=value.away;ws.serializeAttachment(a);this.roster(undefined,meta);return;}
      if(value.type==='lock'){
        if(a.slot!==0||Object.keys(value).sort().join(',')!=='members,type'||meta.locked){ws.close(1008,'invalid_start');return;}
        const members=this.active().map(peer=>{const b=this.attachment(peer);return {slot:b.slot,generation:b.generation};}).sort((a,b)=>a.slot-b.slot);
        if(JSON.stringify(value.members)!==JSON.stringify(members)){this.send(ws,{type:'lockRejected'});this.roster();return;}
        meta.locked=true;meta.expires=Date.now()+6*60*60000;await this.state.storage.put('meta',meta);await this.state.storage.setAlarm(meta.expires);this.send(ws,{type:'locked',members:value.members});return;
      }
      if(!['offer','answer','ice'].includes(String(value.type))||!Number.isInteger(value.target)||Number(value.target)<0||Number(value.target)>2||value.target===a.slot||(a.slot!==0&&value.target!==0)||!Number.isSafeInteger(value.generation)||Number(value.generation)<1||Object.keys(value).sort().join(',')!=='generation,payload,target,type'||!value.payload||typeof value.payload!=='object'||Array.isArray(value.payload)){ws.close(1008,'invalid_signal');return;}
      const payload=value.payload as Record<string,unknown>;
      if(value.type==='offer'&&(a.slot!==0||payload.type!=='offer')||value.type==='answer'&&(a.slot===0||payload.type!=='answer')){ws.close(1008,'invalid_signal_role');return;}
      const target=this.active().find(peer=>{const b=this.attachment(peer);return b.slot===value.target&&b.generation===value.generation;});
      if(target)this.send(target,{type:value.type,from:a.slot,generation:a.generation,payload});
    });
  }
  async webSocketClose(ws:WebSocket):Promise<void>{try{ws.close(1000,'closed');}catch{} // Complete the closing handshake.
    return this.state.blockConcurrencyWhile(async()=>{
    const a=this.attachment(ws),meta=await this.state.storage.get<Meta>('meta');if(!meta||meta.generations?.[a.slot]!==a.generation||a.replaced)return;
    if(this.active(ws).some(peer=>this.attachment(peer).slot===a.slot))return; // A newer socket already took the seat.
    if(!a.bye){
      // Dropped, not left: keep the seat (and the room) for the reconnect grace.
      const until=Math.min(meta.expires,Date.now()+RECONNECT_GRACE_MS);meta.away=meta.away??[0,0,0];meta.away[a.slot]=until;await this.state.storage.put('meta',meta);
      await this.state.storage.setAlarm(Math.min(meta.expires,until));this.roster(ws,meta);return;
    }
    await this.endSeat(meta,a.slot,ws);
  });}
  /** A seat is over: the host (or anyone after the start) ends the room; a lobby guest frees the slot. */
  private async endSeat(meta:Meta,slot:number,except?:WebSocket){
    if(slot===0||meta.locked){for(const peer of this.active(except)){this.send(peer,{type:'ended'});peer.close(1000,'room_closed');}await this.state.storage.deleteAlarm();await this.state.storage.deleteAll();return;}
    meta.tickets[slot]=null;meta.reserved[slot]=0;if(meta.away)meta.away[slot]=0;await this.state.storage.put('meta',meta);this.roster(except,meta);
  }
  async webSocketError(ws:WebSocket):Promise<void>{ws.close(1011,'connection_error');await this.webSocketClose(ws);}
  async alarm():Promise<void>{return this.state.blockConcurrencyWhile(async()=>{
    const meta=await this.state.storage.get<Meta>('meta'),now=Date.now();
    if(!meta||now>=meta.expires){for(const ws of this.active())ws.close(1000,'room_expired');await this.state.storage.deleteAll();return;}
    for(const s of [0,1,2]){const until=awayUntil(meta,s);if(!until||until>now)continue;await this.endSeat(meta,s);if(s===0||meta.locked)return;}
    const next=Math.min(meta.expires,...[0,1,2].map(s=>awayUntil(meta,s)).filter(v=>v>now));await this.state.storage.setAlarm(next);
  });}
}
