// Remembers, on this phone only, the email or phone last used to sign in, so the sign-in
// sheet opens on "Sign in" with the name filled in. Never the password. Cleared on account deletion.
const KEY = 'tanexpo.lastSignIn';

export function rememberSignInName(id: string | undefined | null): void {
  try {
    if (id && id.trim()) localStorage.setItem(KEY, id.trim().slice(0, 120));
  } catch { /* storage blocked: nothing to remember */ }
}

export function lastSignInName(): string {
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}

export function forgetSignInName(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
