import { api, ApiError } from './api';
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

await signIn();
$('main').hidden = false;
$('#logout').addEventListener('click', () => void signOut());
try {
  const { sessions } = await api<{ sessions: Session[] }>('admin/report');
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
