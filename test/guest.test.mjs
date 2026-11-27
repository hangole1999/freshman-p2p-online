import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { chatText } from '../worker/chat.ts';
import { playerName, selfPlayerName, acceptPlayerIdentities } from '../src/player-identity.ts';
import { VERSION } from '../src/version.ts';
import { PROTOCOL } from '../src/net/protocol.ts';

const origin = 'http://127.0.0.1:5173';
function fixture() {
  const requests = [];
  const env = { ALLOWED_ORIGINS: origin, ROOMS: {
    idFromName: name => name,
    get: () => ({ fetch: async request => { requests.push(request); return Response.json({slot: 1, generation: 1}); } }),
  } };
  return { requests, env };
}

test('guest display ignores browser and server-supplied custom display names', () => {
  assert.equal(acceptPlayerIdentities({type:'player-identities',players:[{id:'0',displayName:'Synthetic member'}]}), true);
  assert.equal(playerName('Synthetic member', 0), '[guest] 1P');
  assert.equal(playerName('Synthetic member', '2'), '[guest] 3P');
  assert.equal(selfPlayerName('2P'), '[guest] 2P');
  assert.equal(selfPlayerName('Synthetic member'), '[guest]');
});

test('worker discards the browser verified-player header before room admission', async () => {
  const f = fixture();
  const response = await worker.fetch(new Request(origin+'/api/rooms/AABBCCDD/join', {
    method:'POST', headers:{Origin:origin,'X-Game-Protocol':PROTOCOL,'X-Game-Build':VERSION,'X-Jammit-Verified-Player':'Synthetic%20member'},
  }), f.env);
  assert.equal(response.status, 200);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].headers.has('X-Jammit-Verified-Player'), false);
});

test('origins and protocol/build remain mandatory', async () => {
  const f = fixture();
  for (const headers of [{}, {Origin:'https://example.test'}]) {
    const response = await worker.fetch(new Request(origin+'/api/rooms', {method:'POST',headers}),f.env);
    assert.equal(response.status,403);
  }
  const stale = await worker.fetch(new Request(origin+'/api/rooms', {method:'POST',headers:{Origin:origin}}),f.env);
  assert.equal(stale.status,426);
  assert.equal(f.requests.length,0);
});

test('account API is absent and guest health is explicit', async () => {
  const f = fixture();
  const response = await worker.fetch(new Request(origin+'/api/account', {headers:{Origin:origin}}),f.env);
  assert.equal(response.status,404);
  const health = await (await worker.fetch(new Request(origin+'/health'),f.env)).json();
  assert.equal(health.identity,'guest-slots');
  assert.equal(health.capacity,3);
});

test('chat enforces bounds and control characters', () => {
  assert.equal(chatText(' hello\nteam '),'hello team');
  assert.equal(chatText('a'.repeat(161)),null);
  assert.equal(chatText('hello\u202eteam'),null);
  assert.equal(chatText('  '),null);
  assert.equal(chatText({text:'hello'}),null);
  assert.equal(chatText('普通のチャット · hello team'),'普通のチャット · hello team');
});
