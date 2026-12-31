import { Cosmetic, COSMETICS, Kind } from './cosmetics';
import { Wallet } from './wallet';

const TITLES: Record<Kind, string> = { skin: 'Cannon', trail: 'Shots', name: 'Name' };

const dialog = document.querySelector<HTMLDialogElement>('#shop')!;
const status = dialog.querySelector<HTMLElement>('.mine')!;
const list = dialog.querySelector<HTMLElement>('.items')!;
const coins = (n: number) => `${n.toLocaleString('en-US')} coins`;

let wallet: Wallet;
/** The item whose price has been tapped once. */
let asking: string | null = null;
let busy = false;

dialog.addEventListener('click', (e) => {
  const button = (e.target as HTMLElement).closest('button');
  if (button?.value === 'close') dialog.close();
  else if (button?.value && !busy) void act(COSMETICS.find((c) => c.id === button.value)!);
});

export function showShop(w: Wallet): void {
  if (dialog.open) return;
  wallet = w;
  asking = null;
  draw(`You have ${coins(wallet.balance)}. Looks only: nothing here changes your aim or your odds.`);
  dialog.showModal();
}

async function act(item: Cosmetic): Promise<void> {
  const { owned, worn } = wallet.cosmetics;
  const has = owned.includes(item.id);
  if (!has && asking !== item.id) {
    asking = item.id;
    draw(`Buy ${item.label} for ${coins(item.price)}? You will have ${coins(wallet.balance - item.price)} left. This cannot be undone.`);
    return;
  }
  asking = null;
  busy = true;
  draw('One moment…');
  const taking = worn[item.kind] === item.id;
  const done = has ? await wallet.wear(item.kind, taking ? null : item.id) : await wallet.buy(item);
  busy = false;
  draw(!done ? `That did not work. You have ${coins(wallet.balance)}.`
    : has ? `${item.label} ${taking ? 'off' : 'on'}.`
      : `${item.label} is yours, and it is on. You have ${coins(wallet.balance)}.`);
}

function draw(message: string): void {
  status.textContent = message;
  const focused = (document.activeElement as HTMLButtonElement | null)?.value;
  list.replaceChildren(...(Object.keys(TITLES) as Kind[]).flatMap((kind) => {
    const title = document.createElement('h3');
    title.textContent = TITLES[kind];
    return [title, ...COSMETICS.filter((c) => c.kind === kind).map(row)];
  }));
  if (focused) list.querySelector<HTMLButtonElement>(`button[value="${focused}"]`)?.focus();
}

function row(item: Cosmetic): HTMLElement {
  const { owned, worn } = wallet.cosmetics;
  const div = document.createElement('div');
  const swatch = document.createElement('i');
  swatch.style.background = item.finish === 'holo' ? 'conic-gradient(#ff7ab8, #ffd98a, #9dffb0, #7fe9ff, #b79bff, #ff7ab8)' : item.colour;
  const label = document.createElement('span');
  label.textContent = item.label;
  const button = document.createElement('button');
  button.value = item.id;
  const has = owned.includes(item.id);
  const poor = !has && !wallet.canPay(item.price);
  button.textContent = has ? (worn[item.kind] === item.id ? 'Take off' : 'Put on') : asking === item.id ? 'Confirm' : item.price.toLocaleString('en-US');
  button.setAttribute('aria-label', `${item.label}: ${has || asking === item.id ? button.textContent : coins(item.price)}`);
  button.disabled = busy || poor;
  button.classList.toggle('go', asking === item.id);
  div.append(swatch, label, button);
  return div;
}
