import type { TransactionalEmail } from './resend.ts';
import { hash } from './security.ts';

const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const sendEndpoint = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const encoder = new TextEncoder();
export const sellerMailbox = 'joeltracks2000@gmail.com';

export type GmailFailure = 'retry' | 'authorization_required' | 'rejected' | 'uncertain';

export class GmailMailError extends Error {
  readonly outcome: GmailFailure;
  constructor(outcome: GmailFailure) {
    super('Gmail submission: ' + outcome);
    this.outcome = outcome;
  }
}

function base64(bytes: Uint8Array) {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(text);
}

function subjectHeader(subject: string) {
  const words: string[] = [];
  let word = '';
  let bytes = 0;
  for (const character of subject.replace(/[\u0000-\u001f\u007f]/g, ' ')) {
    const length = encoder.encode(character).length;
    if (bytes + length > 45) {
      words.push(word);
      word = '';
      bytes = 0;
    }
    word += character;
    bytes += length;
  }
  if (word) words.push(word);
  return words.map(part => '=?UTF-8?B?' + base64(encoder.encode(part)) + '?=').join('\r\n ');
}

export async function gmailMessageId(jobKey: string) {
  return '<' + await hash(jobKey) + '@joeltracks.vercel.app>';
}

async function message(email: TransactionalEmail) {
  // Permit only one bare address. The recipient must not add another MIME header or mailbox.
  if (email.to.length > 254 || !/^[^\s@<>()\[\],;:"\\\x00-\x1f\x7f]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email.to)) {
    throw new GmailMailError('rejected');
  }
  const body = base64(encoder.encode(email.text)).match(/.{1,76}/g)?.join('\r\n') ?? '';
  const mime = [
    'From: Joel Tracks <' + sellerMailbox + '>',
    'Reply-To: ' + sellerMailbox,
    'To: ' + email.to,
    'Subject: ' + subjectHeader(email.subject),
    'Date: ' + new Date().toUTCString(),
    'Message-ID: ' + await gmailMessageId(email.idempotencyKey),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body
  ].join('\r\n');
  return base64(encoder.encode(mime)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export function createGmailSender(credentials: GmailCredentials, send: typeof fetch = fetch) {
  let cached: { token: string; expiresAt: number } | undefined;
  async function accessToken() {
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    const { clientId, clientSecret, refreshToken } = credentials;
    const response = await send(tokenEndpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token'
      })
    }).catch(() => { throw new GmailMailError('retry'); });
    if (response.status === 429 || response.status >= 500) throw new GmailMailError('retry');
    if (!response.ok) throw new GmailMailError('authorization_required');
    const result: unknown = await response.json().catch(() => null);
    if (!result || typeof result !== 'object' || !('access_token' in result) ||
        typeof result.access_token !== 'string' || !result.access_token || !('expires_in' in result) ||
        typeof result.expires_in !== 'number' || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
      throw new GmailMailError('authorization_required');
    }
    cached = { token: result.access_token, expiresAt: Date.now() + Math.max(0, result.expires_in - 60) * 1000 };
    return cached.token;
  }

  return async (email: TransactionalEmail): Promise<string> => {
    const raw = await message(email);
    const token = await accessToken();
    const response = await send(sendEndpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw })
    }).catch(() => { throw new GmailMailError('uncertain'); });
    if (response.status === 401) {
      cached = undefined;
      throw new GmailMailError('authorization_required');
    }
    if (response.status === 429) throw new GmailMailError('retry');
    if (response.status === 408 || response.status >= 500) throw new GmailMailError('uncertain');
    if (!response.ok) throw new GmailMailError('rejected');
    const result: unknown = await response.json().catch(() => null);
    if (!result || typeof result !== 'object' || !('id' in result) || typeof result.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(result.id)) {
      throw new GmailMailError('uncertain');
    }
    return result.id;
  };
}
