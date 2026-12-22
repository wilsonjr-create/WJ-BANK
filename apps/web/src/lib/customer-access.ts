/** A simulated customer identifier, not a national identifier or authentication secret. */
export const CUSTOMER_ID = /^wj-\d{4}-\d{4}-\d{4}$/i;
export const LOGIN_ID = /^[a-z0-9][a-z0-9._-]{3,31}$/i;

export function createCustomerId(): string {
  // Rejection sampling avoids modulo bias. The backend's existing UNIQUE constraint
  // is authoritative; don't silently replace an identifier after a failed request.
  let digits = "";
  while (digits.length < 12) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < 250 && digits.length < 12) digits += String(byte % 10);
    }
  }
  return "WJ-" + digits.slice(0, 4) + "-" + digits.slice(4, 8) + "-" + digits.slice(8);
}
export function displayCustomerId(id: string): string {
  return CUSTOMER_ID.test(id) ? id.toUpperCase() : id;
}
export function registrationError(password: string, confirmation: string): string | null {
  if (Array.from(password).length < 12) return "Escolha uma palavra-passe com pelo menos 12 caracteres.";
  if (password.includes("\0") || new TextEncoder().encode(password).length > 72) return "A palavra-passe é demasiado longa ou contém caracteres inválidos.";
  if (password !== confirmation) return "As palavras-passe não coincidem.";
  return null;
}
