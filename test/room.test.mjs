import {test} from 'node:test';import assert from 'node:assert/strict';import {CoopRoom} from '../worker/room.ts';
function fixture(){
 const map=new Map(),sockets=[];let tail=Promise.resolve();const state={storage:{async get(k){return map.has(k)?structuredClone(map.get(k)):undefined;},async put(k,v){map.set(k,structuredClone(v));},async deleteAll(){map.clear();},async setAlarm(){},async deleteAlarm(){}},getWebSockets:()=>sockets,blockConcurrencyWhile(fn){const result=tail.then(fn);tail=result.catch(()=>{});return result;}};
 const make=(slot,generation)=>{let a={slot,generation,minute:Math.floor(Date.now()/60000),count:0};const ws={readyState:1,sent:[],deserializeAttachment:()=>structuredClone(a),serializeAttachment:v=>a=structuredClone(v),send(v){this.sent.push(JSON.parse(v));},close(code,reason){this.code=code;this.reason=reason;this.readyState=3;}};sockets.push(ws);return ws;};
 map.set('meta',{expires:Date.now()+600000,tickets:['h','a','b'],reserved:[1,1,1],generations:[1,2,1],locked:false});return {state,map,sockets,make,room:new CoopRoom(state)};
}
test('a late close from an old occupant cannot clear the current ticket or close replacement',async()=>{
 const f=fixture(),host=f.make(0,1),old=f.make(1,1),current=f.make(1,2);await f.room.webSocketClose(old);assert.equal(f.map.get('meta').tickets[1],'a');assert.equal(host.readyState,1);assert.equal(current.readyState,1);
});
test('room lock is stored durably and survives a fresh object instance',async()=>{
 const f=fixture(),h=f.make(0,1);f.make(1,2);f.make(2,1);await f.room.webSocketMessage(h,JSON.stringify({type:'lock',members:[{slot:0,generation:1},{slot:1,generation:2},{slot:2,generation:1}]}));assert.equal(f.map.get('meta').locked,true);assert.equal(h.sent.at(-1).type,'locked');const fresh=new CoopRoom(f.state);const response=await fresh.fetch(new Request('https://internal/join',{method:'POST'}));assert.equal(response.status,409);
});
test('stale target generations cannot receive signaling and sender identity is server-owned',async()=>{
 const f=fixture(),h=f.make(0,1),guest=f.make(1,2);await f.room.webSocketMessage(h,JSON.stringify({type:'offer',target:1,generation:1,payload:{type:'offer',sdp:'old'}}));assert.equal(guest.sent.length,0);await f.room.webSocketMessage(h,JSON.stringify({type:'offer',target:1,generation:2,payload:{type:'offer',sdp:'new'}}));assert.equal(guest.sent[0].generation,1);assert.equal(guest.sent[0].from,0);assert.equal(guest.sent[0].payload.sdp,'new');
});
test('guest cannot spoof host offer or bypass routing ownership',async()=>{
 const f=fixture();f.make(0,1);const a=f.make(1,2);await f.room.webSocketMessage(a,JSON.stringify({type:'offer',target:0,generation:1,payload:{type:'offer',sdp:'spoof'}}));assert.equal(a.code,1008);
});
test('rate count remains in the socket attachment across DO recreation',async()=>{
 const f=fixture(),h=f.make(0,1);f.make(1,2);for(let i=0;i<241;i++)await new CoopRoom(f.state).webSocketMessage(h,JSON.stringify({type:'ice',target:1,generation:2,payload:{candidate:'test'}}));assert.equal(h.code,1008);assert.equal(h.reason,'rate_limit');
});
test('one occupied slot can lock and a roster race rejects nonfatally',async()=>{const f=fixture(),h=f.make(0,1);await f.room.webSocketMessage(h,JSON.stringify({type:'lock',members:[{slot:0,generation:1},{slot:1,generation:2}]}));assert.equal(h.sent.at(-1).type,'roster');assert.ok(h.sent.some(m=>m.type==='lockRejected'));assert.equal(h.readyState,1);assert.equal(f.map.get('meta').locked,false);await f.room.webSocketMessage(h,JSON.stringify({type:'lock',members:[{slot:0,generation:1}]}));assert.equal(f.map.get('meta').locked,true);});
test('relay uses server source generation and rejects a chat or guest-to-guest bypass',async()=>{const f=fixture(),h=f.make(0,1),a=f.make(1,2),b=f.make(2,1);await f.room.webSocketMessage(a,JSON.stringify({type:'relay',target:0,generation:1,payload:{type:'ping',seq:1}}));assert.deepEqual(h.sent[0],{type:'relay',from:1,generation:2,payload:{type:'ping',seq:1}});await f.room.webSocketMessage(h,JSON.stringify({type:'relay',target:1,generation:1,payload:{type:'ping',seq:2}}));assert.equal(a.sent.length,0);await f.room.webSocketMessage(a,JSON.stringify({type:'relay',target:2,generation:1,payload:{type:'ping',seq:2}}));assert.equal(a.code,1008);await f.room.webSocketMessage(b,JSON.stringify({type:'relay',target:0,generation:1,payload:{type:'chat',text:'bypass'}}));assert.equal(b.code,1008);});
