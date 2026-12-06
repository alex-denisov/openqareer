import { createDecipheriv } from 'node:crypto';

/** Decode the public AES-CBC envelope used by MokaHR's unauthenticated ATS endpoints. */
export function decodeMokaPayload(body: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    throw new Error('vacancy_source_payload_unreadable');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed;
  const envelope = parsed as { data?: unknown; necromancer?: unknown };
  const data = typeof envelope.data === 'string' ? envelope.data : '';
  const key = typeof envelope.necromancer === 'string' ? envelope.necromancer : '';
  if (!data || !key) return parsed;
  try {
    const decipher = createDecipheriv(
      'aes-128-cbc',
      Buffer.from(key, 'utf8'),
      Buffer.from('de7c21ed8d6f50fe', 'utf8'),
    );
    const plain = Buffer.concat([
      decipher.update(Buffer.from(data, 'base64')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(plain) as unknown;
  } catch {
    throw new Error('vacancy_source_payload_unreadable');
  }
}
