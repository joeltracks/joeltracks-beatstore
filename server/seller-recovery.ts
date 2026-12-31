import type { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Bindings } from './app.ts';
import type { TransactionalEmail } from './resend.ts';
import { sellerEmail, SellerAuthError, RecoveryRejected, sellerClient, sellerProviderFailure, type SellerAuth, type SellerRepository, type SellerTokens } from './seller-auth.ts';
import { hash, randomToken, seal, unseal, validToken } from './security.ts';

export interface SellerRecovery {
  issue(): Promise<{ tokenHash: string; userId: string }>;
  exchange(tokenHash: string): Promise<SellerTokens>;
  update(tokens: SellerTokens, password: string): Promise<boolean>;
  send(email: TransactionalEmail): Promise<string>;
}

export function createSellerRecovery(url: string, publicKey: string, secret: string, send: SellerRecovery['send']): SellerRecovery {
  const client = (key: string) => sellerClient(url, key);
  return {
    send,
    async issue() {
      const { data, error } = await client(secret).auth.admin.generateLink({ type: 'recovery', email: sellerEmail });
      if (error || !data.properties.hashed_token || data.user.email?.toLowerCase() !== sellerEmail)
        throw new Error('RECOVERY_UNAVAILABLE');
      return { tokenHash: data.properties.hashed_token, userId: data.user.id };
    },
    async exchange(tokenHash) {
      const { data, error } = await client(publicKey).auth.verifyOtp({ type: 'recovery', token_hash: tokenHash });
      if (error?.code === 'otp_expired') throw new RecoveryRejected('Recovery code unavailable.');
      if (error || !data.session) throw error ?? new Error('Missing recovery session');
      return { accessToken: data.session.access_token, refreshToken: data.session.refresh_token };
    },
    async update(tokens, password) {
      // Only the MFA-verified user's session can change the password. Never use an admin override.
      const api = client(publicKey).auth;
      const { error } = await api.setSession({ access_token: tokens.accessToken, refresh_token: tokens.refreshToken });
      if (error) throw new SellerAuthError('Recovery expired.');
      const result = await api.updateUser({ password });
      if (result.error) throw new SellerAuthError('Password update failed.');
      // Report a sign-out failure separately: the password has already changed.
      try { return !(await api.signOut({ scope: 'global' })).error; }
      catch { return false; }
    }
  };
}

const cookie = '__Host-jt-seller-recovery';
const options = { path: '/', secure: true, httpOnly: true, sameSite: 'Strict' as const };
const expired = 'Recovery expired. Request a new email code.';
const unavailable = 'Password recovery is temporarily unavailable. Please try again later.';
const recoveryHash = (token: string) => hash('seller-recovery:' + token);

// Resume the form after switching to email on mobile. Only POST handlers authorize a change.
export function recoveryStage(c: Parameters<typeof getCookie>[0]) {
  const value = getCookie(c, cookie);
  if (value?.includes('.')) return 'recovery-code';
  return validToken(value) ? 'recovery-password' : 'password';
}

export function registerRecovery(app: Hono<{ Bindings: Bindings }>, recovery: SellerRecovery | undefined,
  services: (env: Bindings) => { auth: SellerAuth; repo: SellerRepository }) {
  app.post('/api/seller/recovery/cancel', async c => {
    const token = getCookie(c, cookie);
    deleteCookie(c, cookie, options);
    if (validToken(token)) await services(c.env).repo.revoke(await recoveryHash(token));
    return c.json({ stage: 'password' });
  });

  app.post('/api/seller/recovery/request', async c => {
    if (!recovery) return c.json({ error: unavailable }, 503);
    const { repo } = services(c.env);
    if (!await repo.rate('seller-recovery-minute', 1, 60))
      return c.json({ error: 'Wait one minute before requesting another code.' }, 429);
    if (!await repo.rate('seller-recovery-hour', 5, 3600))
      return c.json({ error: 'Too many recovery emails. Please try again in an hour.' }, 429);
    const challenge = await recovery.issue();
    const code = String(parseInt(randomToken().slice(0, 12), 16) % 100000000).padStart(8, '0');
    // The email alone carries no Supabase credential. The originating browser also needs this sealed challenge.
    const proof = await seal(c.env.SELLER_SESSION_SECRET! + ':reset:' + code, { ...challenge, expires: Date.now() + 600000 });
    await recovery.send({
      to: sellerEmail, subject: 'Reset your Joel Tracks seller password', idempotencyKey: randomToken(),
      text: 'Your Joel Tracks password reset code is ' + code + '.\n\nEnter it in the same browser within 10 minutes. You will also need your authenticator. Never share either code.\n\nIf you did not request this, ignore this email. Your password has not changed.'
    });
    setCookie(c, cookie, proof, { ...options, maxAge: 600 });
    return c.json({ stage: 'recovery-code' });
  });

  app.post('/api/seller/recovery/check', async c => {
    if (!recovery) return c.json({ error: unavailable }, 503);
    const proof = getCookie(c, cookie);
    const code = (await c.req.json())?.code;
    if (!proof || proof.length > 2048 || !proof.includes('.'))
      return c.json({ error: 'Request a new code and enter it in the same browser on this device.' }, 401);
    if (typeof code !== 'string' || !/^\d{8}$/.test(code)) return c.json({ error: 'Enter the eight-digit email code.' }, 400);
    const { auth, repo } = services(c.env);
    if (!await repo.rate('seller-recovery-check', 10, 600))
      return c.json({ error: 'Too many guesses. Wait ten minutes before starting again.' }, 429);
    const secret = c.env.SELLER_SESSION_SECRET!;
    const challenge = await unseal(secret + ':reset:' + code, proof).catch(() => null);
    if (!challenge) return c.json({ error: 'Check the email code and use the browser that requested it.' }, 400);
    if (challenge.expires <= Date.now()) return c.json({ error: expired }, 401);
    let tokens: SellerTokens;
    try { tokens = await recovery.exchange(challenge.tokenHash); }
    catch (error) {
      if (error instanceof RecoveryRejected)
        return c.json({ error: 'This code expired or was already used. Request a new code.' }, 401);
      const failure = sellerProviderFailure('recovery', error);
      return c.json({error: failure.error}, failure.status);
    }
    const token = randomToken();
    let created = false;
    try {
      const state = await auth.inspect(tokens);
      const id = state.identity;
      if (id.id === challenge.userId && id.confirmed && id.email.toLowerCase() === sellerEmail && state.factors.some(f => f.verified)) {
        created = await repo.create(id.id, id.authSessionId, await recoveryHash(token), await seal(secret, state.tokens), false);
      }
      if (!created) return c.json({ error: 'Recovery requires the verified seller account and its existing authenticator.' }, 403);
    } finally {
      if (!created) await auth.logout(tokens).catch(() => {});
    }
    setCookie(c, cookie, token, { ...options, maxAge: 600 });
    return c.json({ stage: 'recovery-password' });
  });

  app.post('/api/seller/recovery/reset', async c => {
    if (!recovery) return c.json({ error: unavailable }, 503);
    const token = getCookie(c, cookie);
    if (!validToken(token)) return c.json({ error: expired }, 401);
    const body = await c.req.json();
    if (typeof body?.password !== 'string' || body.password.trim().length < 12 || body.password.length > 256)
      return c.json({ error: 'Choose a password with 12 to 256 characters.' }, 400);
    if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code))
      return c.json({ error: 'Enter your six-digit authenticator code.' }, 400);
    const { auth, repo } = services(c.env);
    const key = await recoveryHash(token), lease = randomToken();
    if (!await repo.rate('seller-reset:' + key, 5, 600)) return c.json({ error: 'Too many attempts. Request a new email code.' }, 429);
    const end = (message: string) => {
      deleteCookie(c, cookie, options);
      return c.json({ error: message }, 401);
    };
    const row = await repo.acquire(key, lease);
    if (!row) return end(expired);
    if ('busy' in row) return c.json({ error: 'A reset is already in progress.' }, 409);
    let tokens: SellerTokens | undefined;
    let retry = false;
    let updated = false;
    try {
      const secret = c.env.SELLER_SESSION_SECRET!;
      const state = await auth.inspect(await unseal(secret, row.payload));
      tokens = state.tokens;
      const matches = (id: typeof state.identity) => id.id === row.userId && id.authSessionId === row.authSessionId &&
        id.confirmed && id.email.toLowerCase() === sellerEmail;
      const factor = state.factors.find(f => f.verified);
      if (row.mfa || !matches(state.identity) || !factor) return end(expired);
      const verified = await auth.verify(tokens, factor.id, body.code).catch(() => null);
      if (!verified) {
        retry = await repo.save(key, lease, await seal(secret, tokens));
        return c.json({ error: 'Use the current six-digit code from your authenticator.' }, 400);
      }
      tokens = verified.tokens;
      if (!matches(verified.identity) || verified.identity.aal !== 'aal2' ||
          !verified.factors.some(f => f.verified && f.id === factor.id)) return end(expired);
      // Consume the recovery grant before sending the password change, even on an ambiguous network failure.
      await repo.revoke(key);
      const signedOut = await recovery.update(tokens, body.password);
      updated = true;
      deleteCookie(c, cookie, options);
      return c.json({ stage: 'password', signedOut });
    } catch {
      return end('Could not confirm the change. Try signing in or request another code and choose a different password.');
    } finally {
      if (!retry) {
        if (!updated) await repo.revoke(key).catch(() => {});
        if (!updated && tokens) await auth.logout(tokens).catch(() => {});
      }
    }
  });
}
