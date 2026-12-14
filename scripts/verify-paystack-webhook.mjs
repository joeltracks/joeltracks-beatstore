// Temporary build diagnostic. Never exposed as an HTTP route or included in dist.
const origin = 'https://joeltracks.vercel.app';
const target = origin + '/api/webhooks/paystack';
const endpoints = 'https://api.paystack.co/integration/webhooks/endpoints';
const title = 'Verify the Joel Tracks Paystack webhook on the December 14 production build';
const expires = Date.parse('2026-12-14T08:05:00Z');

export async function verifyWebhook(env, request = fetch, now = Date.now()) {
  if (env.VERCEL_ENV !== 'production' || env.VERCEL !== '1') return 'skipped';
  if (now >= expires || env.VERCEL_GIT_COMMIT_MESSAGE?.trim() !== title) return 'skipped';
  if (env.VERCEL_PROJECT_ID !== 'prj_1Bj5725BEd2wSG5bKOvZuDn02WBd' ||
      env.VERCEL_GIT_COMMIT_REF !== 'codex/checkout-staging' || env.APP_ORIGIN !== origin ||
      env.CHECKOUT_LIVE_ENABLED === 'true' || env.CHECKOUT_STAGING_ENABLED === 'true') return 'blocked';
  const key = env.PAYSTACK_LIVE_SECRET_KEY ?? '';
  if (!/^(?:rk|sk)_live_[A-Za-z0-9_-]{24,}$/.test(key) ||
      !/^whsec_\S+$/.test(env.PAYSTACK_LIVE_WEBHOOK_SECRET ?? '')) return 'credentials-unavailable';

  // Only fixed diagnostic labels and HTTP status codes may reach build logs.
  let step = 'list';
  const signal = AbortSignal.timeout(20000);
  async function call(path, method = 'GET') {
    const response = await request(endpoints + path, {
      method, redirect: 'error', signal, headers: { Authorization: 'Bearer ' + key }
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.status !== true) {
      let hint = '';
      if (response.status === 403 && typeof body?.message === 'string') {
        if (/pilot|early access/i.test(body.message)) hint = '-pilot';
        else if (/scope|permission/i.test(body.message)) hint = '-permission';
      }
      return { error: step + '-rejected-' + response.status + hint };
    }
    return { data: body.data, meta: body.meta };
  }

  try {
    let next = '';
    const matches = [];
    for (let page = 0; page < 5; page++) {
      const result = await call('?limit=50' + (next ? '&next=' + encodeURIComponent(next) : ''));
      if (result.error) return result.error;
      if (!Array.isArray(result.data)) return 'invalid-list';
      matches.push(...result.data.filter(row => row?.webhook_url === target));
      next = result.meta?.next;
      if (next == null) break;
      if (typeof next !== 'string' || !next || next.length > 1024 || page === 4) return 'incomplete-list';
    }
    if (!matches.length) return 'no-api-match';
    if (matches.length !== 1) return 'duplicate-endpoints';
    const [match] = matches;
    const code = match.webhook_url_code;
    if (typeof code !== 'string' || !/^WHK_[A-Za-z0-9_-]{1,128}$/.test(code)) return 'no-endpoint-code';
    if (match.enabled !== true) return 'disabled';
    step = 'details';
    const details = await call('/' + code);
    if (details.error) return details.error;
    const row = details.data;
    if (row?.webhook_url !== target || row.webhook_url_code !== code || row.enabled !== true) return 'endpoint-changed';
    const events = Array.isArray(row.events) ? row.events : row.events?.transactions;
    if (!Array.isArray(events) || !events.includes('charge.success')) return 'missing-charge-success';

    step = 'ping';
    const ping = await call('/' + code + '/ping', 'POST');
    if (ping.error) return ping.error;
    const status = ping.data?.http_status;
    if (!Number.isInteger(status) || status < 100 || status > 599) return 'ping-no-http-status';
    return ping.data.ok === true && status === 200 ? 'verified-200' : 'ping-failed-' + status;
  } catch {
    return step + '-request-failed';
  }
}
