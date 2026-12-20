const actions = new Map([
  ['/api/cart-reminders/request','cart_reminder'],
  ['/api/welcome-offer', 'welcome'],
  ['/api/offers', 'offer'],
  ['/api/access/request', 'purchase_access'],
  ['/api/seller/login', 'seller_login'],
  ['/api/seller/recovery/request', 'seller_recovery']
]);

export function challengeAction(path: string) {
  return actions.get(path);
}

export async function verifyChallenge(secret: string, token: string | undefined, action: string,
  hostname: string, send = fetch): Promise<'valid' | 'invalid' | 'unavailable'> {
  if (!secret) return 'unavailable';
  if (!token || token.length > 2048 || !token.trim()) return 'invalid';
  try {
    const response = await send('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ secret, response: token })
    });
    if (!response.ok) return 'unavailable';
    const result = await response.json();
    if (result.success !== true) {
      return result['error-codes']?.some((code: string) =>
        ['internal-error','missing-input-secret','invalid-input-secret'].includes(code)) ? 'unavailable' : 'invalid';
    }
    return result.hostname === hostname && result.action === action ? 'valid' : 'invalid';
  } catch { return 'unavailable'; }
}
