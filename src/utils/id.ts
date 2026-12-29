/** IDs for browser previews and unsaved editor drafts. Runtime task and run IDs come from Rust. */
export function previewId(): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let timestamp = Date.now(); let prefix = '';
  for (let i = 0; i < 10; i++) { prefix = alphabet[timestamp % 32] + prefix; timestamp = Math.floor(timestamp / 32); }
  return prefix + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => alphabet[n % 32]).join('');
}
