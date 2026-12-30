const STORED = 'coral-kaboom.room';
const VALID = /^[A-Za-z0-9_-]{4,32}$/;

/**
 * The invite token from ?room=, or else the last one used here, or a new one.
 * It ends up in the address bar, ready to share. Nothing is networked yet: it only labels the seats.
 */
export function joinRoom(): string {
  const url = new URL(location.href);
  const asked = url.searchParams.get('room') ?? '';
  let stored = '';
  try {
    stored = localStorage.getItem(STORED) ?? '';
  } catch {
    // Storage blocked: the address bar still keeps it.
  }
  const room = [asked, stored].find((t) => VALID.test(t))
    ?? Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join('');
  try {
    localStorage.setItem(STORED, room);
  } catch {
    // See above.
  }
  if (asked !== room) {
    url.searchParams.set('room', room);
    history.replaceState(null, '', url);
  }
  return room;
}
