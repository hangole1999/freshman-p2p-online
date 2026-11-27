/** Failed or cancelled native sharing never writes to the clipboard. */
export function shareRoomInvite(share: ((data: ShareData) => Promise<void>) | undefined, data: ShareData, unavailable: () => void): Promise<void> {
  const failed = (error: unknown) => { if (error && typeof error === 'object' && (error as {name?: unknown}).name === 'AbortError') return; unavailable(); };
  if (!share) { unavailable(); return Promise.resolve(); }
  try { return Promise.resolve(share(data)).catch(failed); } catch (error) { failed(error); return Promise.resolve(); }
}
