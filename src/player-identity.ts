const slotName = (slot: number) => '[guest] ' + (slot + 1) + 'P';

/** Identity packets are informational. Display names come only from fixed slots. */
export function acceptPlayerIdentities(value: unknown): boolean {
  return !!value && typeof value === 'object' && (value as {type?: unknown}).type === 'player-identities';
}
export function playerName(name: string, id?: string | number): string {
  const slot = typeof id === 'number' ? id : /^[0-2]$/.test(id ?? '') ? Number(id) : -1;
  return Number.isInteger(slot) && slot >= 0 && slot <= 2 ? slotName(slot) : selfPlayerName(name);
}
export function selfPlayerName(name: string): string {
  const match = /^([1-3])P$/.exec(name);
  return match ? slotName(Number(match[1]) - 1) : '[guest]';
}
