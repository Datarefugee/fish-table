import { api } from './api';

interface Row { place: number; name?: string; score?: number; bot?: true; you?: true; open?: true }
interface Board {
  ends_in_ms: number;
  rows: Row[];
  you: { place: number; score: number; to_next: number } | null;
  /** The player's day is being kept off the board as too lucky. */
  held: boolean;
}
type Period = 'daily' | 'weekly';
/** `off`: this account is never on the boards. */
type Boards = Record<Period, Board> & { off: boolean };

const REFRESH = 5000; // ms, as often as the server works them out
const HOW: Record<Period, string> = {
  daily: 'Your best 50 shots in a row today. Points are the fish’s prize multiplier, whatever the shot costs.',
  weekly: 'Your best 5 days this week, added up.',
};

const dialog = document.querySelector<HTMLDialogElement>('#board')!;
const find = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
const [mine, list, how] = [find('.mine'), find('ol'), find('.how')];
let period: Period = 'daily';
let boards: Boards | null = null;
let timer = 0;

dialog.addEventListener('click', (e) => {
  // The backdrop belongs to the dialog itself; everything inside has its own element.
  const value = (e.target as HTMLElement).closest('button')?.value;
  if (value === 'close') dialog.close();
  else if (value === 'daily' || value === 'weekly') {
    period = value;
    draw();
  }
});
dialog.addEventListener('close', () => clearInterval(timer));

export function showLeaderboard(): void {
  if (dialog.open) return;
  boards = null;
  draw('Loading…');
  dialog.showModal();
  void load();
  timer = window.setInterval(() => void load(), REFRESH);
}

async function load(): Promise<void> {
  try {
    boards = await api<Boards>('leaderboard');
    draw();
  } catch {
    if (!boards) draw('Could not load the leaderboard. Trying again…');
  }
}

function draw(message = ''): void {
  for (const b of dialog.querySelectorAll<HTMLButtonElement>('nav button')) b.setAttribute('aria-pressed', String(b.value === period));
  const board = boards?.[period];
  mine.textContent = boards?.off ? 'Demo, admin and test accounts are not on the leaderboard.' : board ? standing(board) : message;
  list.replaceChildren(...(board?.rows ?? []).map(line));
  how.textContent = board ? `${HOW[period]} Resets in ${left(board.ends_in_ms)}.` : '';
}

function standing({ you, held }: Board): string {
  const note = held ? ' A very lucky day is not being counted.' : '';
  if (!you) return note.trim() || 'Catch a fish to get on the board.';
  const next = you.to_next > 0 ? `, ${you.to_next.toLocaleString('en-US')} ${you.to_next === 1 ? 'point' : 'points'} to the next place` : '';
  return `You are number ${you.place} with ${you.score.toLocaleString('en-US')} points${next}.${note}`;
}

function line({ place, name, score, bot, you, open }: Row): HTMLLIElement {
  const li = document.createElement('li');
  li.className = you ? 'you' : open ? 'open' : '';
  const who = document.createElement('span');
  who.textContent = open ? 'Open: be the first' : name!;
  if (bot) {
    const tag = document.createElement('small');
    tag.textContent = 'BOT';
    who.append(tag);
  }
  const rank = document.createElement('span');
  rank.textContent = place === 1 && !open ? '👑' : String(place);
  if (place === 1) rank.setAttribute('aria-label', '1');
  const points = document.createElement('b');
  points.textContent = score?.toLocaleString('en-US') ?? '';
  li.append(rank, who, points);
  return li;
}

function left(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const [d, h, m] = [Math.floor(minutes / 1440), Math.floor(minutes / 60) % 24, minutes % 60];
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}
