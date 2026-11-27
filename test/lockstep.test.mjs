import fs from 'node:fs';
const data=JSON.parse(fs.readFileSync(new URL('../public/reference/game.json',import.meta.url)));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lockstep, parseInput, canonical, stateHash } from '../src/net/lockstep.ts';
test('input packets reject malformed lengths, slots, masks, floats and extra fields',()=>{
  const p={type:'input',tick:1,slot:0,buttons:0};assert.deepEqual(parseInput(p),p);
  for(const v of [null,[],{...p,slot:3},{...p,tick:-1},{...p,tick:.5},{...p,buttons:128},{...p,extra:1}])assert.throws(()=>parseInput(v));
});
test('three-slot lockstep waits, handles cross-tick order and rejects conflict/far future',()=>{
  const b=new Lockstep(1,data);for(let i=0;i<4;i++)assert.equal(b.advance(),true);assert.equal(b.advance(),false);
  for(const tick of [6,5,4])for(const slot of [2,1,0])b.accept({type:'input',tick,slot,buttons:0});
  for(let i=0;i<3;i++)assert.equal(b.advance(),true);assert.equal(b.next,7);
  b.accept({type:'input',tick:7,slot:0,buttons:0});assert.throws(()=>b.accept({type:'input',tick:7,slot:0,buttons:1}));assert.throws(()=>b.accept({type:'input',tick:500,slot:0,buttons:0}));
});
test('600-tick three-peer delivery with reordering produces equal state hashes',async()=>{
  const peers=[new Lockstep(42,data),new Lockstep(42,data),new Lockstep(42,data)];
  for(let tick=0;tick<4;tick++)peers.forEach(p=>p.advance());
  for(let tick=4;tick<604;tick++){
    const packets=[0,1,2].map(slot=>({type:'input',tick,slot,buttons:(tick+slot)%2?16:0}));
    peers.forEach((p,i)=>{(i%2?[...packets].reverse():packets).forEach(v=>p.accept(v));assert.equal(p.advance(),true);});
  }
  const hashes=await Promise.all(peers.map(p=>stateHash(p.state)));assert.equal(new Set(hashes).size,1);
});
test('canonical preserves signed zero and rejects hidden state, sparse/exotic arrays and cycles',()=>{
  assert.notEqual(canonical(-0),canonical(0));assert.equal(canonical({b:1,a:2}),canonical({a:2,b:1}));
  const extra=[1];extra.x=NaN;const cycle={};cycle.self=cycle;
  let calls=0;const getter=Object.defineProperty({},'a',{get(){calls++;return 1},enumerable:true});
  for(const v of [extra,new Array(2),NaN,Infinity,undefined,new Date(),cycle,getter])assert.throws(()=>canonical(v));assert.equal(calls,0);
});
