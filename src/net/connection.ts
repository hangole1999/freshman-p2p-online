import { acceptPlayerIdentities, playerName } from '../player-identity.ts';
import type {GameData} from '../reference/types.ts';
import {VERSION} from '../version.ts';
import {apiBase} from './config.ts';
import {PROTOCOL,parseInput,Lockstep,stateHash} from './lockstep.ts';
import {InputLatch,HashLedger,chooseDelay,exact,slot,hex,HASH_INTERVAL,BUFFER_LIMIT,TICK_MS,players} from './session.ts';
export type Platform={
  now:()=>number;wall:()=>number;base:()=>string;fetch:typeof fetch;
  socket:(url:string,protocols:string[])=>WebSocket;peer:()=>RTCPeerConnection;
  seed:()=>number;hash:typeof stateHash;
  interval:(fn:()=>void)=>ReturnType<typeof setInterval>;clearInterval:(id:ReturnType<typeof setInterval>)=>void;
};
const browserPlatform:Platform={base:()=>apiBase(),now:()=>performance.now(),wall:()=>Date.now(),fetch:(...a)=>fetch(...a),socket:(u,p)=>new WebSocket(u,p),peer:()=>new RTCPeerConnection({iceServers:[]}),seed:()=>crypto.getRandomValues(new Uint32Array(1))[0]||1,hash:stateHash,interval:fn=>setInterval(fn,250),clearInterval:id=>clearInterval(id)};
export type ChatMessage={slot:number;generation:number;seq:number;text:string;displayName?:string};
type Member={slot:number;generation:number;away?:boolean};
/** How long a dropped room connection may take to come back (phone in another app). */
export const RECONNECT_GRACE_MS=180_000;
type Pending={value:Record<string,unknown>;except:number};
/** Three-person host-star transport. Signaling is only required to establish/repair
 * the direct channels. No SDP, candidate addresses or tickets enter diagnostics. */
export class Connection {
  room='';slot=-1;session?:Lockstep;status='연결 준비';error='';errorCode='';hash='';hashTick=0;
  chatMessages:ChatMessage[]=[];chatError='';chatPending?:{seq:number;text:string;since:number};chatRevision=0;
  private chatSeq=0;private chatSeen=new Set<string>();
  ready=[false,false,false];connected=[false,false,false];pausedSlots:number[]=[];delay=4;
  phase:'opening'|'lobby'|'preparing'|'playing'|'ended'='opening';signalAvailable=false;
  private forceRelay=false;private change:()=>void;private data:GameData;private io:Platform;
  private ws?:WebSocket;private abort?:AbortController;private timer?:ReturnType<typeof setInterval>;private disposed=false;
  private peers=new Map<number,RTCPeerConnection>();private channels=new Map<number,RTCDataChannel>();private hello=new Set<number>();private opened=new Set<number>();private early=new Map<number,string[]>();private acknowledged=new Set<number>();private created=new Map<number,number>();private helloSent=new Map<number,number>();
  private generations=[0,0,0];private candidates=new Map<number,RTCIceCandidateInit[]>();private signalChain=Promise.resolve();
  private sent=new Set<number>();private ledger=new HashLedger();private input=new InputLatch();private outbox:Pending[]=[];
  private relayLinks=new Set<number>();private replay=new Map<number,Record<string,unknown>[]>();private recent=new Map<string,Record<string,unknown>>();private active:number[]=[0];
  private round='';private pending?:Lockstep;private prepared=new Map<number,string>();private initialHash='';private preparation?:Record<string,unknown>;
  private expires=0;private phaseSince=0;private lastProgress=0;private lastPing=0;private pingSeq=0;
  private pings=new Map<number,Map<number,number>>();private lastSeen=new Map<number,number>();private rtts=new Map<number,number>();
  private disconnected=new Map<number,number>();private restarted=new Set<number>();private rates=new Map<number,{second:number;count:number}>();
  private manualPause=false;private hidden=false;private pauseSince=0;
  /** Room reconnect: the ticket stays in memory only; the server keeps the seat for the grace. */
  private ticket='';private socketUrl='';private lostSince=0;private reconnectTries=0;private refusals=0;private reconnectTimer?:ReturnType<typeof setTimeout>;private roomEnded=false;
  /** Seats the server reports as briefly away (another app); their silence is not a failure. */
  awaySlots=new Set<number>();
  constructor(change:()=>void,data:GameData,io:Partial<Platform>={},forceRelay=false){this.forceRelay=forceRelay;this.change=change;this.data=data;this.io={...browserPlatform,...io};}
  get members(){return this.generations.flatMap((g,s)=>g?[s]:[]);}
  get participants(){return this.session?[...this.active]:this.members;}
  get canReady(){return this.phase==='lobby'&&this.signalAvailable&&this.connected[this.slot]&&(this.slot===0||this.handshaken(0));}
  get canStart(){return this.slot===0&&this.phase==='lobby'&&this.signalAvailable&&this.members.every(s=>this.ready[s]&&this.connected[s]);}
  get ownPaused(){return this.manualPause;}
  get paused(){return this.pausedSlots.length>0;}
  get alive(){return !this.disposed;}
  get waiting(){return this.session?.waitingSlots??[];}
  diagnostics(){return {players:this.participants,relaySlots:[...this.relayLinks],phase:this.phase,slot:this.slot,delay:this.delay,inputDelayMs:Math.round(this.delay*TICK_MS),rttMs:Object.fromEntries([...this.rtts].map(([s,v])=>[s,Math.round(v)])),bufferedBytes:Math.max(0,this.relayLinks.size?(this.ws?.bufferedAmount??0):0,...[...this.channels.values()].map(c=>c.bufferedAmount)),pendingRelays:this.outbox.length,earlyMessages:[...this.early.values()].reduce((n,r)=>n+r.length,0),waitingSlots:this.waiting,pausedSlots:[...this.pausedSlots],awaySlots:[...this.awaySlots],signaling:this.signalAvailable,recoveringSlots:[...this.disconnected.keys()],hashTick:this.hashTick,errorCode:this.errorCode};}
  async open(room?:string):Promise<void>{
    if(this.disposed)throw Error('closed');if(room!==undefined&&!/^[A-F0-9]{8}$/.test(room))throw Error('방 코드는 영문·숫자 8자리입니다.');
    this.phaseSince=this.lastProgress=this.io.now();this.abort=new AbortController();
    const timeout=setTimeout(()=>this.abort?.abort(),10000);
    try{
      const base=this.io.base(),response=await this.io.fetch(room?`${base}/api/rooms/${room}/join`:`${base}/api/rooms`,{method:'POST',headers:{'X-Game-Protocol':PROTOCOL,'X-Game-Build':VERSION},credentials:'same-origin',referrerPolicy:'no-referrer',signal:this.abort.signal});
      if(this.disposed)return;
      if(!response.ok){const reasons:Record<number,string>={426:'게임이 업데이트됐습니다. 새로고침한 뒤 새 방에서 시작해주세요.',409:'방이 가득 찼거나 이미 시작됐습니다. 새 초대 코드를 확인해주세요.',410:'초대 방이 만료됐습니다. 새 방을 만들어주세요.',429:'방을 너무 자주 만들었습니다. 잠시 후 다시 시도해주세요.'};throw Error(reasons[response.status]??'방에 연결하지 못했습니다.');}
      const info=await response.json() as {room?:string;slot:number;ticket:string;generation:number;expires:number};if(this.disposed)return;
      this.room=room||info.room!;this.slot=info.slot;this.expires=info.expires;this.generations[this.slot]=info.generation;
      if(!/^[A-F0-9]{8}$/.test(this.room)||!slot(this.slot)||!hex(info.ticket,64)||!Number.isSafeInteger(info.generation)||info.generation<1||!Number.isFinite(this.expires)||this.expires<=this.io.wall())throw Error('연결 응답을 확인하지 못했습니다.');
      this.ticket=info.ticket;this.socketUrl=`${base.replace(/^http/,'ws')}/api/rooms/${this.room}/ws`;this.connectSocket();this.timer=this.io.interval(()=>this.maintain());
      this.status='초대 방에 연결 중…';this.change();
    }catch(e){if(!this.disposed)this.fail('open',e instanceof Error&&e.name==='AbortError'?'방 연결 시간이 초과됐습니다. 다시 시도해주세요.':String(e instanceof Error?e.message:e));}
    finally{clearTimeout(timeout);}
  }
  private connectSocket(){
    const ws=this.io.socket(this.socketUrl,[PROTOCOL,'auth.'+this.ticket]);this.ws=ws;let opened=false;
    ws.onopen=()=>{if(this.disposed||this.ws!==ws)return;opened=true;this.refusals=0;this.signalAvailable=true;
      if(this.phase==='opening'){this.phase='lobby';this.phaseSince=this.io.now();this.status='친구를 초대하고 준비를 눌러주세요.';}
      else{this.status='방 연결을 다시 이었습니다.';this.chatError='';this.lostSince=0;this.reconnectTries=0;if(this.hidden)this.sendAway(true);}
      this.change();};
    ws.onmessage=e=>{if(this.ws!==ws)return;this.signalChain=this.signalChain.then(()=>{if(!this.disposed)return this.signal(e.data);}).catch(()=>this.fail('signal','연결 정보를 처리하지 못했습니다. 새 방을 만들어주세요.'));};
    ws.onerror=()=>{if(this.ws===ws)this.signalLost(opened);};ws.onclose=()=>{if(this.ws===ws)this.signalLost(opened);};
  }
  /** The room socket dropped (often a phone in another app). The seat stays on the server for
   * the grace; reconnect quietly with the same ticket. A room that really ended still ends. */
  private signalLost(opened=true){if(this.disposed)return;if(this.ws){this.ws.onopen=this.ws.onmessage=this.ws.onclose=this.ws.onerror=null;}
    this.chatPending=undefined;this.chatError='채팅 연결이 끊겼습니다.';this.signalAvailable=false;
    if(this.roomEnded||!this.ticket){if(this.phase==='playing'){this.status='중개 연결은 끊겼지만 직접 연결로 경기 중입니다.';this.change();}else this.fail('signaling_lost','대기실 연결이 끊겼습니다. 새 방으로 다시 시작해주세요.');return;}
    const now=this.io.now();if(!this.lostSince)this.lostSince=now;if(!opened)this.refusals++;
    const online=typeof navigator==='undefined'||navigator.onLine!==false;
    if(now-this.lostSince>RECONNECT_GRACE_MS||(online&&!this.hidden&&this.refusals>=8)){if(this.phase==='playing'){this.status='중개 연결은 끊겼지만 직접 연결로 경기 중입니다.';this.change();return;}this.fail('signaling_lost','대기실 연결이 끊겼습니다. 새 방으로 다시 시작해주세요.');return;}
    this.status=this.phase==='playing'?'중개 연결은 끊겼지만 직접 연결로 경기 중입니다.':'방 연결을 다시 잇는 중…';this.change();
    clearTimeout(this.reconnectTimer);this.reconnectTimer=setTimeout(()=>this.reconnect(),Math.min(10000,1000*2**Math.min(this.reconnectTries++,4)));}
  private reconnect(){if(this.disposed||this.signalAvailable)return;clearTimeout(this.reconnectTimer);const old=this.ws;if(old){old.onopen=old.onmessage=old.onclose=old.onerror=null;try{old.close();}catch{}}this.connectSocket();}
  private sendAway(away:boolean){if(this.ws?.readyState===1)try{this.ws.send(JSON.stringify({type:'away',away}));}catch{}}
  /** Page visible again or network back: reconnect now instead of waiting for the backoff. */
  resume(){if(this.disposed||this.signalAvailable||!this.ticket||this.roomEnded)return;this.reconnectTries=0;this.refusals=0;this.reconnect();}
  get canChat(){return !this.disposed&&this.signalAvailable&&this.slot>=0&&this.ws?.readyState===1;}
  isCurrentChatAuthor(message:ChatMessage){return this.generations[message.slot]===message.generation;}
  sendChat(text:string):number|false{
    if(!this.canChat||this.chatPending){this.chatError='채팅 연결을 확인해주세요.';this.chatRevision++;this.change();return false;}
    const value=text.normalize('NFC').replace(/[\r\n\t]+/g,' ').trim();
    if(!value||value.length>160)return false;
    const seq=++this.chatSeq;this.chatPending={seq,text:value,since:this.io.now()};this.chatError='';
    try{this.ws!.send(JSON.stringify({type:'chat',seq,text:value}));}catch{this.chatPending=undefined;this.chatError='전송하지 못했습니다. 내용을 보존했습니다.';}
    this.chatRevision++;this.change();return this.chatPending?.seq??false;
  }
  private sendSignal(type:string,target?:number,payload?:unknown){if(this.ws?.readyState!==1)throw Error('signaling unavailable');this.ws.send(JSON.stringify(type==='lock'?{type,members:this.members.map(slot=>({slot,generation:this.generations[slot]}))}:{type,target,generation:this.generations[target!],payload}));}
  private async signal(raw:unknown):Promise<void>{
    if(typeof raw!=='string'||raw.length>40000)throw Error('signal size');const m=JSON.parse(raw);if(acceptPlayerIdentities(m)){this.change();return;}if(!m||typeof m!=='object')throw Error('signal');
    if(m.type==='chat'||m.type==='chatRejected'){
      if(m.type==='chatRejected'){
        if(this.chatPending?.seq===m.seq){this.chatPending=undefined;this.chatError=m.code==='rate'?'메시지를 너무 빠르게 보냈습니다. 잠시 후 다시 보내주세요.':'메시지를 보낼 수 없습니다. 내용을 확인해주세요.';this.chatRevision++;this.change();}return;
      }
      if(!exact(m,'type,slot,generation,seq,text')||!slot(m.slot)||!Number.isSafeInteger(m.generation)||m.generation<1||!Number.isSafeInteger(m.seq)||m.seq<1||typeof m.text!=='string'||m.text.length>160)return;
      const id=`${m.slot}:${m.generation}:${m.seq}`;if(this.chatSeen.has(id))return;
      this.chatSeen.add(id);while(this.chatSeen.size>100)this.chatSeen.delete(this.chatSeen.values().next().value!);
      this.chatMessages.push({slot:m.slot,generation:m.generation,seq:m.seq,text:m.text,displayName:playerName(String(m.slot+1)+"P",m.slot)});if(this.chatMessages.length>80)this.chatMessages.shift();
      if(m.slot===this.slot&&m.generation===this.generations[this.slot]&&this.chatPending?.seq===m.seq){this.chatPending=undefined;this.chatError='';}
      this.chatRevision++;this.change();return;
    }
    if(m.type==='joined'){if(m.slot!==this.slot||m.generation!==this.generations[this.slot])throw Error('identity');this.connected[this.slot]=true;this.change();return;}
    if(m.type==='roster'){
      if(!Array.isArray(m.members)||m.members.length>3||m.members.some((v:Member)=>!slot(v.slot)||!Number.isSafeInteger(v.generation)||v.generation<1)||new Set(m.members.map((v:Member)=>v.slot)).size!==m.members.length)throw Error('roster');
      const away=new Set((m.members as Member[]).filter(v=>v.away===true&&v.slot!==this.slot).map(v=>v.slot));if([...away].some(s=>!this.awaySlots.has(s)))this.status='친구가 잠깐 다른 앱에 있어요 · 돌아오면 이어집니다';
      else if(!away.size&&this.awaySlots.size)this.status=this.phase==='playing'?'방 연결을 다시 이었습니다.':'친구를 초대하고 준비를 눌러주세요.';
      for(const s of this.awaySlots)if(!away.has(s))this.lastSeen.set(s,this.io.now());this.awaySlots=away;
      if(this.phase==='playing')return; // A lost signaling socket alone does not end healthy P2P.
      if(this.phase==='preparing'&&m.members.map((v:Member)=>v.slot).join(',')!==this.active.join(',')){if(this.slot===0&&!this.pending){this.phase='lobby';this.ready=[false,false,false];this.status='참가자가 바뀌었습니다. 준비 후 다시 시작해주세요.';}else{this.fail('preparation_left','시작 준비 중 참가자가 나갔습니다. 새 방에서 시작해주세요.');return;}}
      const next=[0,0,0];for(const v of m.members as Member[])next[v.slot]=v.generation;
      if(next[this.slot]!==this.generations[this.slot])throw Error('own generation');
      if(this.slot===0&&next.some((v,i)=>v!==this.generations[i])){if(next.some((v,i)=>this.generations[i]>0&&v!==this.generations[i]))this.ready=[false,false,false];else for(const s of [0,1,2])if(next[s]!==this.generations[s])this.ready[s]=false;}
      for(const s of [0,1,2])if(s!==this.slot&&next[s]!==this.generations[s])this.dropPeer(s);
      this.generations=next;if(this.slot===0){this.connected=[true,this.handshaken(1),this.handshaken(2)];for(const s of [1,2])if(next[s]&&!this.peers.has(s))await this.peer(s,true);this.lobbyState();}
      this.change();return;
    }
    if(m.type==='lockRejected'){if(this.slot===0&&this.phase==='preparing'){this.phase='lobby';this.ready=[false,false,false];this.status='참가자가 바뀌었습니다. 준비 후 다시 시작해주세요.';this.change();}return;}
    if(m.type==='relay'){if(!slot(m.from)||m.from===this.slot||(this.slot!==0&&m.from!==0)||m.generation!==this.generations[m.from])return;this.useRelay(m.from);this.message(m.from,JSON.stringify(m.payload));return;}
    if(m.type==='locked'){if(this.slot!==0||this.phase!=='preparing'||this.pending)throw Error('unexpected lock');if(JSON.stringify(m.members)!==JSON.stringify(this.active.map(slot=>({slot,generation:this.generations[slot]}))))throw Error('lock members');await this.prepareHost();return;}
    if(m.type==='ended'){this.roomEnded=true;this.signalLost();return;}
    if(!['offer','answer','ice'].includes(m.type))throw Error('unknown signal');
    if(!slot(m.from)||m.from===this.slot||(this.slot!==0&&m.from!==0))throw Error('source');
    if(m.generation!==this.generations[m.from])return; // Already-replaced lobby occupant.
    if(this.relayLinks.has(m.from))return;const pc=this.peers.get(m.from)??await this.peer(m.from,false);if(this.disposed||!pc)return;
    try{if(m.type==='offer'){
      if(this.slot===0||m.payload?.type!=='offer')throw Error('offer role');
      await pc.setRemoteDescription(m.payload);if(!this.current(m.from,pc))return;await this.flushIce(m.from,pc);if(!this.current(m.from,pc))return;const answer=await pc.createAnswer();if(!this.current(m.from,pc))return;await pc.setLocalDescription(answer);if(this.current(m.from,pc))this.sendSignal('answer',m.from,pc.localDescription);
    }else if(m.type==='answer'){
      if(this.slot!==0||m.payload?.type!=='answer')throw Error('answer role');await pc.setRemoteDescription(m.payload);if(this.current(m.from,pc))await this.flushIce(m.from,pc);
    }else if(pc.remoteDescription)await pc.addIceCandidate(m.payload);
    else{const row=this.candidates.get(m.from)??[];if(row.length>=64)throw Error('ice limit');row.push(m.payload);this.candidates.set(m.from,row);}}catch(error){if(this.relayLinks.has(m.from))return;if(this.signalAvailable){this.useRelay(m.from);return;}throw error;}
  }
  private current(s:number,pc:RTCPeerConnection){return !this.disposed&&this.peers.get(s)===pc;}
  private async flushIce(s:number,pc:RTCPeerConnection){const pending=this.candidates.get(s)??[];this.candidates.delete(s);for(const c of pending){if(!this.current(s,pc))return;await pc.addIceCandidate(c);}}
  private async peer(s:number,offer:boolean):Promise<RTCPeerConnection|undefined>{
    if(this.forceRelay){this.useRelay(s);return;}let pc:RTCPeerConnection;try{pc=this.io.peer();}catch{this.useRelay(s);return;}this.peers.set(s,pc);this.lastSeen.set(s,this.io.now());this.created.set(s,this.io.now());
    pc.onicecandidate=e=>{if(e.candidate&&this.current(s,pc)&&this.signalAvailable)try{this.sendSignal('ice',s,e.candidate.toJSON());}catch{this.signalLost();}};
    pc.onconnectionstatechange=()=>{
      if(!this.current(s,pc))return;
      if(pc.connectionState==='connected'){this.disconnected.delete(s);this.restarted.delete(s);this.change();}
      else if(['disconnected','failed'].includes(pc.connectionState)){
        if(!this.disconnected.has(s))this.disconnected.set(s,this.io.now());this.status=`${s+1}P 연결을 복구하는 중…`;this.change();
        if(pc.connectionState==='failed'&&this.slot===0&&this.signalAvailable&&!this.restarted.has(s)){this.restarted.add(s);this.signalChain=this.signalChain.then(async()=>{if(!this.current(s,pc))return;const offer=await pc.createOffer({iceRestart:true});if(!this.current(s,pc))return;await pc.setLocalDescription(offer);if(this.current(s,pc))this.sendSignal('offer',s,pc.localDescription);}).catch(()=>{if(this.signalAvailable)this.useRelay(s);else this.fail('ice_restart','직접 연결을 복구하지 못했습니다.');});}
      }else if(pc.connectionState==='closed'){if(this.signalAvailable)this.useRelay(s);else this.fail('peer_closed','친구 연결이 종료됐습니다. 새 방에서 시작해주세요.');}
    };
    pc.ondatachannel=e=>{if(this.current(s,pc))this.channel(s,e.channel);else e.channel.close();};
    if(offer)try{this.channel(s,pc.createDataChannel(PROTOCOL,{ordered:true}));const offer=await pc.createOffer();if(!this.current(s,pc))return pc;await pc.setLocalDescription(offer);if(this.current(s,pc))this.sendSignal('offer',s,pc.localDescription);}catch(error){if(this.signalAvailable){this.useRelay(s);return;}throw error;}
    return pc;
  }
  private dropPeer(s:number){const ch=this.channels.get(s),pc=this.peers.get(s);this.channels.delete(s);this.peers.delete(s);if(ch){ch.onclose=ch.onmessage=ch.onerror=ch.onopen=null;ch.close();}if(pc){pc.onconnectionstatechange=pc.onicecandidate=pc.ondatachannel=null;pc.close();}this.hello.delete(s);this.opened.delete(s);this.early.delete(s);this.acknowledged.delete(s);this.created.delete(s);this.helloSent.delete(s);this.connected[s]=false;this.relayLinks.delete(s);this.replay.delete(s);for(const map of [this.candidates,this.pings,this.lastSeen,this.rtts,this.disconnected,this.rates])map.delete(s);this.restarted.delete(s);}
  private channel(s:number,ch:RTCDataChannel){
    if(this.disposed||ch.label!==PROTOCOL||!ch.ordered||ch.maxRetransmits!==null||ch.maxPacketLifeTime!==null||this.channels.has(s)){ch.close();if(!this.disposed)this.fail('channel','호환되는 직접 연결을 만들지 못했습니다. 모두 새로고침해주세요.');return;}
    this.channels.set(s,ch);ch.bufferedAmountLowThreshold=BUFFER_LIMIT/2;
    ch.onopen=()=>{if(this.disposed||this.channels.get(s)!==ch||this.opened.has(s))return;try{if(!this.sendHello(s))return;this.opened.add(s);this.flushOutbox();}catch{this.fail('hello_send','직접 연결을 시작하지 못했습니다. 새 방에서 시작해주세요.');}};
    ch.onmessage=e=>{if(this.disposed||this.channels.get(s)!==ch)return;try{if(!this.opened.has(s))ch.onopen?.(new Event('open'));this.message(s,e.data);}catch(e){const known=['hello','before hello','lobby','ready','prepare','prepared','commit','session','slot ownership','hash','pause','packet rate','packet size','input bounds','conflicting input','conflicting committed input','state mismatch'];const code=e instanceof Error&&known.includes(e.message)?e.message.replaceAll(' ','_'):'invalid';this.fail('packet_'+code,code==='hello'?'게임 버전 또는 자료가 다릅니다. 모두 새로고침하고 새 방에서 시작해주세요.':'친구 입력이나 상태가 일치하지 않습니다. 모두 새로고침하고 새 방에서 시작해주세요.');}};
    ch.onbufferedamountlow=()=>{try{if(!this.disposed)this.flushOutbox();}catch{this.fail('send','전송 연결이 종료됐습니다.');}};
    ch.onclose=()=>{if(this.disposed||this.channels.get(s)!==ch)return;if(this.signalAvailable)this.useRelay(s);else this.fail('channel_closed','직접 연결과 중계 연결이 모두 끊겼습니다.');};
    ch.onerror=()=>{if(!this.disposed&&this.channels.get(s)===ch){if(this.signalAvailable)this.useRelay(s);else if(!this.disconnected.has(s))this.disconnected.set(s,this.io.now());}};
    if(ch.readyState==='open')ch.onopen(new Event('open'));
  }
  private handshaken(s:number){return this.hello.has(s)&&this.acknowledged.has(s);}
  private sendHello(s:number){const sent=this.sendDirect(s,{type:'hello',slot:this.slot,generation:this.generations[this.slot],protocol:PROTOCOL,build:VERSION,source:this.data.source.sha256});if(sent)this.helloSent.set(s,this.io.now());return sent;}
  private useRelay(s:number){
    if(this.disposed||this.relayLinks.has(s)||!this.signalAvailable)return;
    this.relayLinks.add(s);const ch=this.channels.get(s),pc=this.peers.get(s);this.channels.delete(s);this.peers.delete(s);
    if(ch){ch.onopen=ch.onmessage=ch.onclose=ch.onerror=ch.onbufferedamountlow=null;ch.close();}
    if(pc){pc.ondatachannel=pc.onicecandidate=pc.onconnectionstatechange=null;pc.close();}
    this.disconnected.delete(s);this.restarted.delete(s);this.candidates.delete(s);this.opened.add(s);this.created.set(s,this.io.now());this.lastSeen.set(s,this.io.now());
    this.replay.set(s,[...this.recent.values()].filter(p=>p.slot!==s&&(this.slot===0||p.slot===this.slot)));this.sendHello(s);this.flushReplay(s);this.change();
  }
  private flushReplay(s:number){if(!this.handshaken(s))return;const row=this.replay.get(s);if(!row)return;while(row.length){if(!this.sendDirect(s,row[0]))return;row.shift();}this.replay.delete(s);this.recoverStart(s);}
  private recoverStart(s:number){if(!this.handshaken(s)||!this.relayLinks.has(s))return;if(this.slot===0){if(this.phase==='preparing'&&this.preparation&&!this.prepared.has(s))this.sendDirect(s,this.preparation);else if(this.phase==='playing')this.sendDirect(s,{type:'commit',round:this.round});}else if(this.phase==='preparing'&&this.initialHash)this.sendDirect(0,{type:'prepared',round:this.round,hash:this.initialHash});}
  private remember(p:Record<string,unknown>){this.recent.set(`${p.slot}:${p.tick}`,p);for(const [key,value] of this.recent)if(Number(value.tick)<(this.session?.next??0)-64)this.recent.delete(key);}
  private writable(s:number){if(this.relayLinks.has(s))return !!this.signalAvailable&&this.ws?.readyState===1&&(this.ws.bufferedAmount??0)<=BUFFER_LIMIT;const ch=this.channels.get(s);return !!ch&&ch.readyState==='open'&&ch.bufferedAmount<=BUFFER_LIMIT;}
  private sendDirect(s:number,value:Record<string,unknown>):boolean{if(!this.writable(s))return false;if(this.relayLinks.has(s))this.sendSignal('relay',s,value);else this.channels.get(s)!.send(JSON.stringify(value));return true;}
  private sendAll(value:Record<string,unknown>,except=-1):boolean{
    const targets=this.members.filter(s=>s!==this.slot&&s!==except&&(this.slot===0||s===0));if(targets.some(s=>!this.opened.has(s)||!this.writable(s)))return false;
    for(const s of targets)this.sendDirect(s,value);return true;
  }
  private enqueue(value:Record<string,unknown>,except=-1){if(this.outbox.length>=256)throw Error('relay budget');this.outbox.push({value,except});this.flushOutbox();}
  private flushOutbox(){while(this.outbox.length){const p=this.outbox[0];if(!this.sendAll(p.value,p.except))return;this.outbox.shift();}}
  private lobbyState(){if(this.slot!==0)return;this.connected=[true,this.handshaken(1),this.handshaken(2)];this.enqueue({type:'lobby',ready:[...this.ready],connected:[...this.connected]});}
  setReady(ready:boolean){if(!this.canReady)return;this.ready[this.slot]=ready;if(this.slot===0)this.lobbyState();else this.enqueue({type:'ready',ready});this.change();}
  requestStart(){if(!this.canStart)return;this.active=this.members;this.phase='preparing';this.phaseSince=this.io.now();this.status='시작 상태를 확인하는 중…';this.change();try{this.sendSignal('lock');}catch{this.fail('start_lock','방 시작을 확인하지 못했습니다.');}}
  private async prepareHost(){
    this.round=this.io.seed().toString(16).padStart(8,'0')+this.io.seed().toString(16).padStart(8,'0');this.delay=chooseDelay(this.active.filter(s=>s!==0).map(s=>this.rtts.get(s)??NaN));const seed=this.io.seed();this.pending=new Lockstep(seed,this.data,this.delay,this.active);this.initialHash=await this.io.hash(this.pending.state);if(this.disposed)return;this.prepared.set(0,this.initialHash);this.preparation={type:'prepare',seed,delay:this.delay,round:this.round,players:[...this.active]};this.enqueue(this.preparation);this.finishPrepare();
  }
  private finishPrepare(){if(this.prepared.size===this.active.length){this.enqueue({type:'commit',round:this.round});if(this.outbox.length)throw Error('start congestion');this.commit();}}
  private commit(){if(this.disposed||this.phase!=='preparing'||!this.pending||!this.round)throw Error('start state');this.session=this.pending;this.pending=undefined;this.phase='playing';this.lastProgress=this.phaseSince=this.io.now();this.input.clear();this.status=this.active.length+'인 연결됨';this.change();if(this.hidden||this.manualPause)this.publishPause();}
  setButtons(buttons:number){if(this.phase==='playing'&&!this.disposed&&!this.paused)this.input.update(buttons);}
  clearButtons(){this.input.clear();}
  setPaused(value:boolean){this.manualPause=value;this.publishPause();}
  setHidden(value:boolean){this.hidden=value;this.sendAway(value);
    if(!value){/* Our own time in another app is not the friends' silence. */const now=this.io.now();for(const s of this.lastSeen.keys())this.lastSeen.set(s,now);for(const s of this.disconnected.keys())this.disconnected.set(s,now);this.lastProgress=now;if(this.phase==='preparing'||this.phase==='opening')this.phaseSince=now;this.resume();}
    this.publishPause();}
  private publishPause(){if(this.phase!=='playing'||this.disposed)return;const paused=this.manualPause||this.hidden;this.applyPause(this.slot,paused);this.enqueue({type:'pause',slot:this.slot,paused,round:this.round});this.change();}
  private applyPause(s:number,paused:boolean){const set=new Set(this.pausedSlots);if(paused)set.add(s);else set.delete(s);const was=this.paused;this.pausedSlots=[...set].sort();if(this.paused&&!was)this.pauseSince=this.io.now();if(was&&!this.paused)this.lastProgress=this.io.now();if(paused)this.input.clear();}
  private message(from:number,raw:unknown){
    if(typeof raw!=='string'||raw.length>1024)throw Error('packet size');const m=JSON.parse(raw);if(!m||typeof m!=='object'||Array.isArray(m))throw Error('packet');
    const second=Math.floor(this.io.now()/1000),rate=this.rates.get(from)??{second,count:0};if(rate.second!==second){rate.second=second;rate.count=0;}if(++rate.count>180)throw Error('packet rate');this.rates.set(from,rate);this.lastSeen.set(from,this.io.now());
    if(m.type==='hello'){
      if(!exact(m,'type,slot,generation,protocol,build,source')||m.slot!==from||m.generation!==this.generations[from]||m.protocol!==PROTOCOL||m.build!==VERSION||m.source!==this.data.source.sha256)throw Error('hello');
      this.sendDirect(from,{type:'helloAck',generation:this.generations[this.slot]});
      this.hello.add(from);this.connected[from]=this.handshaken(from);this.flushReplay(from);if(this.slot===0)this.lobbyState();if(this.handshaken(from))this.ping(from);this.change();const queued=this.early.get(from)??[];this.early.delete(from);for(const raw of queued)this.message(from,raw);return;
    }
    if(m.type==='helloAck'){
      if(!exact(m,'type,generation')||m.generation!==this.generations[from])throw Error('hello');this.acknowledged.add(from);this.connected[from]=this.handshaken(from);this.flushReplay(from);if(this.slot===0)this.lobbyState();if(this.handshaken(from))this.ping(from);this.change();return;
    }
    if(!this.hello.has(from)){const queued=this.early.get(from)??[];if(queued.length>=8||!['ping','pong','lobby','ready','leave'].includes(m.type))throw Error('before hello');queued.push(raw);this.early.set(from,queued);return;}
    if(m.type==='ping'){if(!exact(m,'type,seq')||!Number.isSafeInteger(m.seq)||m.seq<0)throw Error('ping');this.sendDirect(from,{type:'pong',seq:m.seq});return;}
    if(m.type==='pong'){
      if(!exact(m,'type,seq')||!Number.isSafeInteger(m.seq))throw Error('pong');const sent=this.pings.get(from)?.get(m.seq);if(sent!==undefined){this.pings.get(from)!.delete(m.seq);const sample=Math.max(0,this.io.now()-sent);this.rtts.set(from,this.rtts.has(from)?this.rtts.get(from)!*.75+sample*.25:sample);}return;
    }
    if(m.type==='lobby'){
      if(from!==0||this.slot===0||!exact(m,'type,ready,connected')||![m.ready,m.connected].every(a=>Array.isArray(a)&&a.length===3&&a.every(v=>typeof v==='boolean')))throw Error('lobby');if(this.phase==='lobby'){this.ready=[...m.ready];this.connected=[...m.connected];this.change();}return;
    }
    if(m.type==='ready'){if(this.slot!==0||!exact(m,'type,ready')||typeof m.ready!=='boolean')throw Error('ready');if(this.phase==='lobby'){this.ready[from]=m.ready;this.lobbyState();this.change();}return;}
    if(m.type==='prepare'){
      if(from===0&&m.round===this.round&&(this.phase==='preparing'||this.phase==='playing')){this.recoverStart(0);return;}
      if(from!==0||this.slot===0||this.phase!=='lobby'||!players(m.players)||!m.players.includes(this.slot)||m.players.join(',')!==this.members.join(',')||!m.players.every((s:number)=>this.ready[s])||!exact(m,'type,seed,delay,round,players')||!Number.isInteger(m.seed)||m.seed<1||m.seed>0xffffffff||!hex(m.round,16))throw Error('prepare');
      this.active=[...m.players];this.phase='preparing';this.phaseSince=this.io.now();this.round=m.round;this.delay=m.delay;this.pending=new Lockstep(m.seed,this.data,m.delay,this.active);this.status='시작 상태를 확인하는 중…';this.change();
      void this.io.hash(this.pending.state).then(hash=>{if(!this.disposed&&this.phase==='preparing'){this.initialHash=hash;this.enqueue({type:'prepared',hash,round:this.round});}}).catch(()=>this.fail('initial_hash','시작 상태를 비교하지 못했습니다.'));return;
    }
    if(m.type==='prepared'){
      if(this.slot===0&&this.phase==='playing'&&exact(m,'type,hash,round')&&m.round===this.round&&m.hash===this.initialHash){this.sendDirect(from,{type:'commit',round:this.round});return;}
      if(this.slot!==0||this.phase!=='preparing'||!exact(m,'type,hash,round')||m.round!==this.round||!hex(m.hash,64)||m.hash!==this.initialHash)throw Error('prepared');this.prepared.set(from,m.hash);
      this.finishPrepare();return;
    }
    if(m.type==='commit'){if(from===0&&this.slot!==0&&this.phase==='playing'&&exact(m,'type,round')&&m.round===this.round)return;if(from!==0||this.slot===0||!exact(m,'type,round')||m.round!==this.round)throw Error('commit');this.commit();return;}
    if(m.type==='leave'){if(!exact(m,'type') )throw Error('leave');if(this.phase==='playing'||this.phase==='preparing')this.fail('left','친구가 나가 경기가 끝났습니다. 새 방에서 시작해주세요.');else if(from===0)this.fail('host_left','방장이 방을 닫았습니다.');else{this.dropPeer(from);this.ready=[false,false,false];this.lobbyState();this.change();}return;}
    if(this.phase!=='playing'||!this.session||m.round!==this.round)throw Error('session');
    if(!slot(m.slot)||!this.active.includes(m.slot)||m.slot===this.slot||(this.slot===0&&m.slot!==from))throw Error('slot ownership');
    if(m.type==='input'){
      if(!exact(m,'type,tick,slot,buttons,round'))throw Error('input');this.session.accept(parseInput({type:'input',tick:m.tick,slot:m.slot,buttons:m.buttons}));this.remember(m);if(this.slot===0)this.enqueue(m,from);
    }else if(m.type==='hash'){
      if(!exact(m,'type,slot,tick,hash,round')||!Number.isInteger(m.tick)||m.tick<Math.max(0,this.session.next-240)||m.tick>this.session.next+128||m.tick%HASH_INTERVAL||!hex(m.hash,64))throw Error('hash');this.ledger.accept(m.tick,m.slot,m.hash);this.confirm(m.tick);if(this.slot===0)this.enqueue(m,from);
    }else if(m.type==='pause'){
      if(!exact(m,'type,slot,paused,round')||typeof m.paused!=='boolean')throw Error('pause');this.applyPause(m.slot,m.paused);if(this.slot===0)this.enqueue(m,from);this.change();
    }else throw Error('message');
  }
  private confirm(tick:number){const hash=this.ledger.confirmed(tick,this.active.length-1);if(hash&&tick>this.hashTick){this.hash=hash.slice(0,12);this.hashTick=tick;this.change();}}
  advance(buttons:number):boolean{
    const s=this.session;if(!s||this.disposed)return false;this.setButtons(buttons);if(this.paused)return false;
    try{
      this.flushOutbox();if(this.outbox.length)return false;const target=s.next+s.delay;
      if(!this.sent.has(target)){const p=parseInput({type:'input',tick:target,slot:this.slot,buttons:this.input.peek()});if(!this.sendAll({...p,round:this.round}))return false;s.accept(p);this.remember({...p,round:this.round});this.input.commit();this.sent.add(target);}
      if(!s.advance())return false;this.lastProgress=this.io.now();this.sent.delete(s.next-1);this.ledger.prune(s.next);
      if(s.next%HASH_INTERVAL===0){const tick=s.next,state=s.state;void this.io.hash(state).then(hash=>{if(this.disposed)return;this.ledger.record(tick,hash);this.confirm(tick);this.enqueue({type:'hash',tick,slot:this.slot,hash,round:this.round});}).catch(()=>this.fail('desync','상태 비교가 일치하지 않습니다. 모두 새로고침하고 새 방에서 시작해주세요.'));}
      return true;
    }catch{this.fail('advance','입력 전송이나 상태 동기화가 일치하지 않습니다. 새 방에서 시작해주세요.');return false;}
  }
  private ping(s:number){if(!this.handshaken(s))return;const seq=++this.pingSeq,map=this.pings.get(s)??new Map<number,number>();while(map.size>=4)map.delete(map.keys().next().value!);if(this.sendDirect(s,{type:'ping',seq})){map.set(seq,this.io.now());this.pings.set(s,map);}}
  private maintain(){
    if(this.disposed)return;const now=this.io.now();
    try{
      if(this.chatPending&&now-this.chatPending.since>8000){this.chatPending=undefined;this.chatError='전송 확인이 늦습니다. 대화를 확인한 뒤 다시 보내주세요.';this.chatRevision++;this.change();}
      for(const [s,ch] of this.channels)if(ch.readyState==='open'&&!this.handshaken(s)&&now-(this.helloSent.get(s)??-1000)>=1000){if(!this.opened.has(s))ch.onopen?.(new Event('open'));else this.sendHello(s);}
      for(const s of this.relayLinks)this.flushReplay(s);this.flushOutbox();
      if(this.phase==='opening'&&!this.hidden&&now-this.phaseSince>15000){this.fail('socket_timeout','방 연결 시간이 초과됐습니다. 다시 시도해주세요.');return;}
      if(this.phase==='lobby'&&this.io.wall()>=this.expires){this.fail('expired','초대 방이 만료됐습니다. 새 방에서 시작해주세요.');return;}
      if(this.phase==='preparing'&&now-this.phaseSince>20000){this.fail('prepare_timeout','시작 준비에 응답하지 않는 참가자가 있습니다. 새 방에서 시작해주세요.');return;}
      if(this.phase==='playing'&&!this.paused&&!this.awaySlots.size&&now-this.lastProgress>30000){this.fail('stalled','친구 입력을 30초 동안 받지 못했습니다. 새 방에서 시작해주세요.');return;}
      if(this.paused&&now-this.pauseSince>5*60000){this.fail('pause_timeout','일시정지가 5분을 넘어 경기가 끝났습니다. 새 방에서 시작해주세요.');return;}
      for(const [s,time] of this.disconnected)if(now-time>1500&&this.signalAvailable){this.useRelay(s);}else if(now-time>12000){this.fail('disconnected',`${s+1}P 직접 연결을 복구하지 못했습니다. 다른 네트워크 또는 새 방에서 다시 시도해주세요.`);return;}
      for(const [s,time] of this.lastSeen){if(!this.handshaken(s)&&!this.relayLinks.has(s)&&now-(this.created.get(s)??time)>4000&&this.signalAvailable){this.useRelay(s);continue;}if(!this.handshaken(s)&&now-(this.created.get(s)??time)>20000){this.fail('nat',`${s+1}P와 직접 연결되지 않았습니다. VPN·기업망 대신 다른 네트워크에서 다시 시도해주세요.`);return;}if(this.handshaken(s)&&!this.paused&&!this.awaySlots.has(s)&&!this.hidden&&now-time>20000){this.fail('heartbeat',`${s+1}P의 응답이 끊겼습니다. 새 방에서 시작해주세요.`);return;}}
      if(now-this.lastPing>=2000){this.lastPing=now;for(const s of this.hello)this.ping(s);this.change();}
    }catch{this.fail('transport','직접 연결을 유지하지 못했습니다. 새 방에서 시작해주세요.');}
  }
  private fail(code:string,reason:string){if(this.disposed)return;this.errorCode=code;this.error=reason;this.dispose();this.change();}
  dispose(){
    if(this.disposed)return;try{this.sendAll({type:'leave'});}catch{}try{if(this.ws?.readyState===1)this.ws.send(JSON.stringify({type:'bye'}));}catch{}clearTimeout(this.reconnectTimer);this.disposed=true;this.phase='ended';this.abort?.abort();if(this.timer!==undefined)this.io.clearInterval(this.timer);
    if(this.ws){this.ws.onopen=this.ws.onmessage=this.ws.onclose=this.ws.onerror=null;this.ws.close();}for(const s of [...this.peers.keys()])this.dropPeer(s);
    this.chatPending=undefined;this.chatMessages=[];this.chatSeen.clear();this.chatRevision++;this.relayLinks.clear();this.replay.clear();this.recent.clear();this.outbox=[];this.sent.clear();this.ledger.clear();this.input.clear();this.prepared.clear();this.pending=undefined;this.candidates.clear();this.pings.clear();this.rates.clear();this.signalAvailable=false;
  }
}
