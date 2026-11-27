import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {Network} from './support/network.mjs';import {InputLatch,HashLedger,chooseDelay,BUFFER_LIMIT} from '../src/net/session.ts';
import {Lockstep,stateHash} from '../src/net/lockstep.ts';
const data=JSON.parse(fs.readFileSync(new URL('../public/reference/game.json',import.meta.url)));
test('three open channels do not auto-start; every ready and initial hash must agree',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const peers=await n.lobby();assert.ok(peers.every(c=>!c.session&&!c.error));assert.deepEqual(peers[0].connected,[true,true,true]);assert.equal(peers[0].canStart,false);peers[0].requestStart();await n.settle();assert.equal(n.locked,false);
 await n.start();assert.ok(peers.every(c=>c.session&&!c.error),JSON.stringify(peers.map(c=>({phase:c.phase,error:c.error}))));assert.equal(new Set(peers.map(c=>c.delay)).size,1);assert.deepEqual(await Promise.all(peers.map(c=>stateHash(c.session.state))),[await stateHash(peers[0].session.state),await stateHash(peers[0].session.state),await stateHash(peers[0].session.state)]);
});
test('three real runtimes keep identical state through relay, reliable queueing and hash acknowledgements',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const peers=await n.lobby();await n.start();await n.play(600);assert.ok(peers.every(c=>!c.error),JSON.stringify(peers.map(c=>c.error)));assert.equal(new Set(await Promise.all(peers.map(c=>stateHash(c.session.state)))).size,1);assert.ok(peers.every(c=>c.hashTick===600&&c.hash));assert.equal(new Set(peers.map(c=>c.hash)).size,1);
});
test('initial-state disagreement aborts before any simulation is exposed',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());await n.lobby(2);const c=n.create({hash:async()=> 'f'.repeat(64)});await c.open('AABBCCDD');await n.settle();await n.start();assert.equal(n.connections[0].phase,'ended');assert.ok(n.connections.every(c=>!c.session));
});
test('short press/release survives between render frames and is consumed once',()=>{
 const i=new InputLatch();i.update(16);i.update(0);assert.equal(i.peek(),16);assert.equal(i.peek(),16);i.commit();assert.equal(i.peek(),0);i.update(2);i.commit();assert.equal(i.peek(),2);i.clear();assert.equal(i.peek(),0);assert.throws(()=>i.update(128));
});
test('a short multiplayer attack enters the transmitted future tick even when already released',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const [host]=await n.lobby();await n.start();host.setButtons(16);host.setButtons(0);host.advance(0);await n.settle();const packet=n.packets.map(p=>JSON.parse(p.raw)).find(p=>p.type==='input'&&p.slot===0);assert.equal(packet.buttons,16);assert.equal(packet.tick,host.delay);
});
test('negotiated delay is bounded and adapts to measured star RTT',()=>{
 assert.equal(chooseDelay([]),4);assert.equal(chooseDelay([10,20]),2);assert.equal(chooseDelay([120,90]),4);assert.equal(chooseDelay([250,70]),7);assert.equal(chooseDelay([900,50]),8);assert.equal(chooseDelay([NaN]),4);for(const delay of [2,3,4,8]){const b=new Lockstep(42,data,delay);for(let i=0;i<delay;i++)assert.ok(b.advance());assert.equal(b.advance(),false);}assert.throws(()=>new Lockstep(42,data,9));
});
test('committed input retries are idempotent but conflicting history is rejected',()=>{
 const s=new Lockstep(42,data,2);s.advance();s.accept({type:'input',slot:0,tick:0,buttons:0});assert.throws(()=>s.accept({type:'input',slot:0,tick:0,buttons:16}));
});
test('hashes are attributed to individual peers, duplicate retries do not fill a quorum',()=>{
 const l=new HashLedger(),a='a'.repeat(64),b='b'.repeat(64);l.record(120,a);l.accept(120,1,a);for(let i=0;i<10;i++)l.accept(120,1,a);assert.equal(l.confirmed(120),undefined);l.accept(120,2,a);assert.equal(l.confirmed(120),a);assert.throws(()=>l.accept(120,1,b));l.prune(400);assert.equal(l.confirmed(120),undefined);
});
test('temporary disconnected is recoverable and does not immediately end the game',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const peers=await n.lobby();await n.start();const pc=peers[0].peers.get(1);pc.state('disconnected');await n.elapse(1000);assert.ok(peers.every(c=>!c.error));pc.state('connected');await n.play(120);assert.ok(peers.every(c=>!c.error));
});
test('unrecovered disconnected has a finite grace deadline',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const peers=await n.lobby();await n.start();peers[0].ws.close();await n.settle();peers[0].peers.get(1).state('disconnected');await n.elapse(12001);assert.equal(peers[0].errorCode,'disconnected');
});
test('signaling closure after commit does not stop healthy direct play',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const peers=await n.lobby();await n.start();peers[0].ws.close();await n.settle();assert.ok(peers.every(c=>c.alive&&!c.signalAvailable));await n.play(120);assert.equal(new Set(peers.map(c=>c.hash)).size,1);assert.ok(peers.every(c=>!c.error));
});
test('lobby guest replacement clears stale peer and resets readiness',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const [h,a]=await n.lobby(2);const old=h.peers.get(1);h.setReady(true);a.setReady(true);await n.settle();a.dispose();await n.settle();assert.equal(h.alive,true);assert.equal(h.peers.has(1),false);const replacement=n.create();await replacement.open('AABBCCDD');await n.settle();assert.ok(h.peers.get(1)!==old);assert.equal(h.connected[1],true);assert.deepEqual(h.ready,[false,false,false]);assert.equal(replacement.slot,1);
});
test('pause owners are independent; all must resume and paused taps are discarded',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const p=await n.lobby();await n.start();p[0].setPaused(true);p[1].setPaused(true);await n.settle();const before=p.map(c=>c.session.next);for(const c of p){c.setButtons(16);assert.equal(c.advance(16),false);}assert.deepEqual(p.map(c=>c.session.next),before);p[0].setPaused(false);await n.settle();assert.ok(p.every(c=>c.paused));p[1].setPaused(false);await n.settle();assert.ok(p.every(c=>!c.paused));assert.ok(p.every(c=>c.input.peek()===0));await n.play(120);assert.equal(new Set(p.map(c=>c.hash)).size,1);
});
test('backpressure holds local commit, preserves relays and resumes in order',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const p=await n.lobby();await n.start();const ch=p[0].channels.get(2);ch.bufferedAmount=BUFFER_LIMIT+1;const before=p[0].session.next;assert.equal(p[0].advance(16),false);assert.equal(p[0].session.next,before);p[1].advance(32);await n.settle();assert.ok(p[0].diagnostics().pendingRelays>0);ch.bufferedAmount=0;ch.onbufferedamountlow();await n.play(120);assert.ok(p.every(c=>!c.error));assert.equal(new Set(await Promise.all(p.map(c=>stateHash(c.session.state)))).size,1);
});
test('late fetch completion after cancellation cannot create a socket or notify UI',async()=>{
 let resolve,opened=0,changes=0;const {Connection}=await import('../src/net/connection.ts');const c=new Connection(()=>changes++,data,{base:()=> 'http://127.0.0.1:8996',fetch:()=>new Promise(r=>resolve=r),socket:()=>{opened++;throw Error('unexpected');}});const pending=c.open();c.dispose();resolve({ok:true,json:async()=>({})});await pending;assert.equal(opened,0);assert.equal(changes,0);
});
test('a peer cannot inject another slot input',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const p=await n.lobby();await n.start();p[1].channels.get(0).send(JSON.stringify({type:'input',slot:2,tick:4,buttons:16,round:p[1].round}));await n.settle();assert.equal(p[0].errorCode,'packet_slot_ownership');
});
test('unequal delayed links and jitter wait without diverging or growing queues',async t=>{
 const n=new Network(data);n.lag=35;t.after(()=>n.dispose());const p=await n.lobby();await n.start();assert.ok(p.every(c=>c.session&&!c.error));
 for(let frame=0;frame<700&&p[0].session.next<240;frame++){n.lag=[5,20,70,35][frame%4];for(const c of p)c.advance(frame%9===0?16:0);await n.elapse(42);}
 // Complete with a common finite target; inputs already sent stay immutable.
 n.lag=5;const target=Math.max(...p.map(c=>c.session.next))+120;for(let frame=0;frame<2000&&p.some(c=>c.session.next<target);frame++){for(const c of p)if(c.session.next<target)c.advance(0);await n.elapse(42);}
 assert.ok(p.every(c=>c.alive&&c.session.next===target),JSON.stringify(p.map(c=>c.diagnostics())));assert.equal(new Set(await Promise.all(p.map(c=>stateHash(c.session.state)))).size,1);assert.ok(p.every(c=>c.diagnostics().pendingRelays<32&&c.session.pendingRows<16));
});
test('dispose invalidates pending offers and removes timers/handlers',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const p=await n.lobby();const host=p[0],before=n.changes;host.dispose();const atDispose=n.changes;await n.elapse(30000);assert.equal(host.phase,'ended');assert.equal(host.peers.size,0);assert.equal(host.channels.size,0);assert.equal(host.candidates.size,0);assert.ok(n.changes>=before);const ownTimer=host.timer;assert.equal(n.timers.has(ownTimer),false);assert.equal(host.error,'');
});
test('a late signal for a replaced generation is ignored',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());const [h,a]=await n.lobby(2);const oldGeneration=a.generations[1];a.dispose();await n.settle();const replacement=n.create();await replacement.open('AABBCCDD');await n.settle();const pc=h.peers.get(1);await h.signal(JSON.stringify({type:'answer',from:1,generation:oldGeneration,payload:{type:'answer',sdp:'obsolete'}}));assert.equal(h.peers.get(1),pc);assert.equal(h.error,'');
});

test('missing initial application hello is retried and never permits premature ready',async t=>{
 const n=new Network(data);n.dropHello=2;t.after(()=>n.dispose());const peers=await n.lobby();for(let i=0;i<60&&!peers[0].connected.every(Boolean);i++)await n.elapse(100);assert.ok(peers.every(c=>c.alive&&!c.error));assert.ok(peers[0].connected.every(Boolean));await n.start();assert.ok(peers.every(c=>c.session&&!c.error));
});

test('redundant unpause packets do not extend a stalled session deadline',async t=>{const n=new Network(data);t.after(()=>n.dispose());const p=await n.lobby();await n.start();const progress=p[0].lastProgress;await n.elapse(500);p[0].setPaused(false);assert.equal(p[0].lastProgress,progress);});

test('offer resolution after cancellation never mutates the already closed peer',async t=>{
 const n=new Network(data);t.after(()=>n.dispose());let resolve,mutations=0;const pc={connectionState:'new',createDataChannel:()=>({label:'reference-port-6',ordered:true,maxRetransmits:null,maxPacketLifeTime:null,readyState:'connecting',bufferedAmount:0,close(){}}),createOffer:()=>new Promise(r=>resolve=r),async setLocalDescription(){mutations++;},close(){this.connectionState='closed';}};
 const h=n.create({peer:()=>pc});await h.open();await n.settle();const guest=n.create();await guest.open('AABBCCDD');await n.settle();assert.equal(typeof resolve,'function');h.dispose();resolve({type:'offer',sdp:'unused'});await n.settle();assert.equal(mutations,0);assert.equal(h.error,'');
});
