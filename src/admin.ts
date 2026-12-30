import { api, ApiError, Balance, newKey } from './api';
import { signIn, signOut } from './login';

interface Session {
  session: number;
  player: string;
  started: string;
  shots: number;
  hitRate: number;
  expectedHitRate: number;
  measuredReturn: number;
  difference: number;
  sigmas: number;
  flag: 'high' | 'low' | null;
  fewShots: boolean;
}

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const el = (tag: string, text: string, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const signed = (v: number, digits: number) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(digits)}`;

function card(s: Session): HTMLElement {
  const li = el('li', '', s.flag ? 'flagged' : '');
  li.append(el('h2', s.player), el('p', new Date(s.started).toLocaleString()));
  if (s.flag) {
    li.append(el('p', `Return too ${s.flag}: outside 3 sigma${s.fewShots ? '. Under 500 shots, so it may just be luck' : ''}`, 'flag'));
  }
  const dl = document.createElement('dl');
  for (const [name, value] of [
    ['Shots', s.shots.toLocaleString()],
    ['Hit rate', `${pct(s.hitRate)} (expect ${pct(s.expectedHitRate)})`],
    ['Return', s.measuredReturn.toFixed(3)],
    ['Vs 0.95', signed(s.difference, 3)],
    ['Sigma', signed(s.sigmas, 1)],
  ]) {
    const row = document.createElement('div');
    row.append(el('dt', name), el('dd', value));
    dl.append(row);
  }
  li.append(dl);
  return li;
}

const MESSAGES: Record<string, string> = {
  no_such_player: 'No player has that name.',
  invalid_delta: 'Enter a whole number of coins, from 1 to 1,000,000,000.',
  invalid_note: 'Enter a reason, up to 200 characters.',
  not_admin: 'This account is not an admin.',
};

/** The credit and debit form. The balance shown is always one the server sent. */
function setUpAdjust(): void {
  const form = $<HTMLFormElement>('#adjust');
  const { username, amount, note } = Object.fromEntries(
    ['username', 'amount', 'note'].map((name) => [name, form.elements.namedItem(name) as HTMLInputElement]));
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  const alert = form.querySelector<HTMLElement>('[role=alert]')!;
  const holds = (name: string, { balance }: Balance) => `${name} has ${balance.toLocaleString()} coins`;
  let lookups = 0;
  /** The request still without an answer. Sending the same again reuses its key, so it cannot count twice. */
  let unanswered = { asked: '', key: '' };

  const look = async () => {
    const name = username.value.trim();
    const mine = ++lookups; // a slow answer about an earlier name is dropped
    status.textContent = alert.textContent = '';
    if (!name) return;
    try {
      const player = await api<Balance & { username: string }>(`admin/player?username=${encodeURIComponent(name)}`);
      if (mine === lookups) status.textContent = holds(player.username, player);
    } catch (err) {
      if (mine === lookups) alert.textContent = err instanceof ApiError ? MESSAGES[err.code] ?? 'Something went wrong.' : "Can't reach the server.";
    }
  };
  username.addEventListener('change', () => void look());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const debit = (event.submitter as HTMLButtonElement | null)?.value === 'debit';
    const delta = amount.valueAsNumber * (debit ? -1 : 1);
    const name = username.value.trim();
    const buttons = form.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    lookups++;
    const body = { username: name, delta, note: note.value };
    const asked = JSON.stringify(body);
    if (unanswered.asked !== asked) unanswered = { asked, key: newKey() };
    alert.textContent = '';
    try {
      const after = await api<Balance & { username: string }>('admin/adjust', body, { key: unanswered.key });
      unanswered = { asked: '', key: '' };
      status.textContent = `${debit ? 'Took' : 'Added'} ${Math.abs(delta).toLocaleString()}. ${holds(after.username, after)}`;
      amount.value = note.value = '';
    } catch (err) {
      if (err instanceof ApiError && err.status < 500) unanswered = { asked: '', key: '' };
      if (err instanceof ApiError && err.code === 'insufficient_balance') {
        status.textContent = holds(name, err.body as Balance);
        alert.textContent = 'That is more than the player has. Nothing was taken.';
      } else if (err instanceof ApiError && err.status < 500) {
        alert.textContent = MESSAGES[err.code] ?? 'Something went wrong. Nothing was changed.';
      } else {
        status.textContent = '';
        alert.textContent = 'No answer from the server, so it may have gone through. Press the same button again to be sure: it will not count twice.';
      }
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  });
  form.hidden = false;
}

await signIn();
$('main').hidden = false;
$('#logout').addEventListener('click', () => void signOut());
try {
  const { sessions } = await api<{ sessions: Session[] }>('admin/report');
  setUpAdjust();
  const only = $<HTMLInputElement>('#only');
  const show = () => {
    const shown = only.checked ? sessions.filter((s) => s.flag) : sessions;
    $('#list').replaceChildren(...shown.map(card));
  };
  $('#summary').textContent = sessions.length
    ? `${sessions.filter((s) => s.flag).length} of the last ${sessions.length} sessions flagged.`
    : 'No shots yet.';
  only.addEventListener('change', show);
  show();
} catch (err) {
  $('.only').hidden = true;
  $('#summary').textContent = err instanceof ApiError && err.status === 403
    ? 'This account is not an admin.'
    : "Can't reach the server. Reload to try again.";
}
