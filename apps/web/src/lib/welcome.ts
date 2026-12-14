/** Whether this device has seen the welcome / how-to-play screen. */
export const WELCOMED_KEY = 'fe.welcomed.v1';

export function hasSeenWelcome() {
  try {
    return localStorage.getItem(WELCOMED_KEY) === '1';
  } catch {
    return true;
  }
}

export function markWelcomed() {
  try {
    localStorage.setItem(WELCOMED_KEY, '1');
  } catch {
    /* private mode: just show it again next time */
  }
}
