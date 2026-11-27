import { CoopRuntime } from '../reference/coop.ts';
import {MIN_DELAY,MAX_DELAY,players} from './session.ts';
import type { GameData } from '../reference/types.ts';
export {PROTOCOL} from './protocol.ts';
export const DELAY = 4;
export type Packet = { type: 'input'; tick: number; slot: number; buttons: number };
export function parseInput(v: unknown): Packet {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new TypeError('packet');
  const p = v as Packet;
  if (Object.keys(p).sort().join(',') !== 'buttons,slot,tick,type' || p.type !== 'input' || !Number.isInteger(p.tick) || p.tick < 0 || p.tick > 0xffffffff || !Number.isInteger(p.slot) || p.slot < 0 || p.slot > 2 || !Number.isInteger(p.buttons) || p.buttons < 0 || p.buttons > 127) throw new TypeError('input bounds');
  return p;
}
export function canonical(value: unknown): string {
  const seen = new Set<object>(); let nodes = 0;
  const visit = (v: unknown, depth = 0): string => {
    if (++nodes > 100000 || depth > 96) throw new TypeError('state budget');
    if (v === null || typeof v === 'boolean' || typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v)) return Object.is(v, -0) ? '-0' : JSON.stringify(v);
    if (!v || typeof v !== 'object' || seen.has(v) || Object.getOwnPropertySymbols(v).length) throw new TypeError('invalid state');
    const array = Array.isArray(v);
    if (Object.getPrototypeOf(v) !== (array ? Array.prototype : Object.prototype) && !(Object.getPrototypeOf(v) === null && !array)) throw new TypeError('plain state only');
    const descriptors = Object.getOwnPropertyDescriptors(v);
    for (const [key, desc] of Object.entries(descriptors)) if (!(array && key === 'length') && (!('value' in desc) || !desc.enumerable)) throw new TypeError('state property');
    seen.add(v);
    let output: string;
    if (array) {
      if (Object.keys(v).length !== v.length) throw new TypeError('dense array only');
      const rows: string[] = [];
      for (let i = 0; i < v.length; i++) { if (!Object.hasOwn(v, i)) throw new TypeError('array hole'); rows.push(visit(descriptors[i].value, depth + 1)); }
      output = '[' + rows.join(',') + ']';
    } else output = '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + visit(descriptors[k].value, depth + 1)).join(',') + '}';
    seen.delete(v); return output;
  };
  return visit(value);
}
export async function stateHash(s: unknown): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical(s))))].map(x => x.toString(16).padStart(2, '0')).join('');
}
export class Lockstep {
  rt: CoopRuntime; next = 0;
  get state() { return this.rt.snapshot(); }
  private rows = new Map<number, Map<number, number>>();
  private history=new Map<number,number[]>();
  readonly delay:number;readonly players:readonly number[];
  get waitingSlots(){const row=this.rows.get(this.next);return this.players.filter(slot=>!row?.has(slot));}
  get pendingRows(){return this.rows.size;}
  constructor(seed: number, data: GameData, delay=DELAY,active:readonly number[]=[0,1,2]) {
    if(!players(active))throw Error('players');this.players=[...active];
    if(!Number.isInteger(delay)||delay<MIN_DELAY||delay>MAX_DELAY)throw Error('delay bounds');this.delay=delay;
    this.rt = new CoopRuntime(data, seed,active);
    for (let tick = 0; tick < delay; tick++) for (let slot = 0; slot < 3; slot++) this.accept({ type: 'input', tick, slot, buttons: 0 });
  }
  accept(raw: unknown): void {
    const p = parseInput(raw);if(!this.players.includes(p.slot)){if(p.buttons!==0)throw Error('inactive input');return;}
    if (p.tick < this.next) {const old=this.history.get(p.tick);if(old&&old[p.slot]!==p.buttons)throw Error('conflicting committed input');return;}
    if (p.tick > this.next + 128) throw new RangeError('future window');
    const row = this.rows.get(p.tick) ?? new Map<number, number>();
    if (row.has(p.slot) && row.get(p.slot) !== p.buttons) throw new Error('conflicting input');
    row.set(p.slot, p.buttons); this.rows.set(p.tick, row);
  }
  advance(): boolean {
    const row = this.rows.get(this.next); if (!row || row.size !== this.players.length) return false;
    const buttons=[row.get(0)??0,row.get(1)??0,row.get(2)??0];this.rt.stepTeam(buttons);this.history.set(this.next,buttons);for(const tick of this.history.keys())if(tick<this.next-128)this.history.delete(tick);
    this.rows.delete(this.next++); return true;
  }
}
