import { Account, api, ApiError, hasToken, setToken } from './api';

const MESSAGES: Record<string, string> = {
  username_taken: 'That username is taken.',
  wrong_username_or_password: 'Wrong username or password.',
  rate_limited: 'Too many tries. Wait a minute, then try again.',
  invalid_username_or_password_format: 'Use 3 to 32 letters, numbers, - or _ for the username, and at least 8 characters for the password.',
};
const UNREACHABLE = "Can't reach the server. Check your connection and try again.";

/** Resumes the saved session, or shows the form until the player signs up or logs in. */
export async function signIn(): Promise<Account> {
  const form = document.querySelector<HTMLFormElement>('#login')!;
  const message = form.querySelector<HTMLElement>('[role=alert]')!;
  if (hasToken()) {
    try {
      return await api<Account>('me');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) setToken('');
      else message.textContent = UNREACHABLE;
    }
  }
  form.hidden = false;
  return new Promise((resolve) => {
    const enter = async (path: string, body: object) => {
      const buttons = form.querySelectorAll('button');
      buttons.forEach((b) => { b.disabled = true; });
      message.textContent = '';
      try {
        const account = await api<Account & { token: string }>(path, body);
        setToken(account.token);
        (document.activeElement as HTMLElement | null)?.blur(); // closes the phone keyboard
        form.remove();
        resolve(account);
      } catch (err) {
        message.textContent = err instanceof ApiError ? MESSAGES[err.code] ?? 'Something went wrong. Try again.' : UNREACHABLE;
        message.scrollIntoView({ block: 'nearest' }); // off screen on a small phone
        buttons.forEach((b) => { b.disabled = false; });
      }
    };
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const { username, password } = Object.fromEntries(new FormData(form));
      const path = (event.submitter as HTMLButtonElement | null)?.value === 'signup' ? 'signup' : 'login';
      void enter(path, { username: String(username).trim(), password });
    });
    // Not on the admin page.
    form.querySelector('#demo')?.addEventListener('click', () => void enter('demo', {}));
  });
}

/** Ends the session here and on the server, then returns to the form. */
export async function signOut(): Promise<void> {
  await api('logout', {}).catch(() => {});
  setToken('');
  location.reload();
}
