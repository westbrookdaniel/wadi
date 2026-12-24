/** The server's own rules, for whatever makes up a password. */
export const newPassword = { autoComplete: 'new-password', minLength: 8, maxLength: 1024, passwordrules: 'minlength: 8; maxlength: 1024; allowed: ascii-printable;' }

/** For a field password managers would otherwise fill, or offer to save as a login. */
export const notALogin = { autoComplete: 'off', 'data-1p-ignore': '', 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' }

type PasswordCredentialConstructor = new (data: { id: string; password: string }) => Credential

/** Asks the browser to save a login that has just worked. Signing in never waits for it or fails because of it. */
export function offerToSave(email: string, password: string) {
  const { PasswordCredential } = window as { PasswordCredential?: PasswordCredentialConstructor }
  if (!PasswordCredential) return
  try { navigator.credentials.store(new PasswordCredential({ id: email, password })).catch(() => {}) } catch { /* Not allowed here. */ }
}
