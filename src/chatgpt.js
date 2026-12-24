// "Continue with ChatGPT": lets answers use the person's own ChatGPT plan.
// Follows https://developers.openai.com/siwc/token-sharing-open-source
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const RESOURCE = 'https://api.openai.com/v1';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const FIRST_TIME_CLIENT = 'dynamic_agent_client'; // only starts a registration; never saved
const CALLBACK_PATH = '/auth/callback';
const USUAL_PORT = 1455;
const RENEW_EARLY_MS = 10 * 60_000;
const NEARLY_EXPIRED_MS = 60_000;
const JUST_RENEWED_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const DEAD_SIGN_IN = new Set([
  'invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused',
]);
const FASTEST_FIRST = ['gpt-6-luna', 'gpt-6.1-terra'];

const random = () => crypto.randomBytes(32).toString('base64url');
const MISMATCH = 'The reply from ChatGPT did not match this sign-in. Try again';

const MARK = fs.readFileSync(path.join(__dirname, '..', 'ui', 'mark.svg'), 'utf8');

// What the browser shows after OpenAI's page. Never put anything from the address in here.
function page(title, message) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Cheetah</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: start; padding: 32px; box-sizing: border-box; background: #0b0b0c; color: #a8a7a3; font: 18px/28px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  svg { width: 160px; height: 97px; }
  h1 { margin: 16px 0 8px; color: #f4f2ee; font: 600 40px/46px "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif; letter-spacing: -0.02em; }
  p { margin: 0; }
</style>
<body>${MARK}<h1>${title}</h1><p>${message}</p></body></html>`;
}

async function listen(server) {
  for (const port of [USUAL_PORT, 0]) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
      });
      return server.address().port;
    } catch (error) {
      if (port === 0 || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    }
  }
}

function createChatGPT({
  load, save, openExternal, fetch = globalThis.fetch, now = Date.now, issuer = 'https://auth.openai.com', api = RESOURCE, signInTimeoutMs = 5 * 60_000,
}) {
  let record = load() ?? {};
  let refreshing = null;
  let cancelSignIn = () => {};

  function update(next) {
    record = next;
    save(record);
  }
  const registration = ({ hostId, clientId }) => ({ hostId, ...(clientId && { clientId }) });

  async function request(url, options) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
      throw new Error('No connection to ChatGPT');
    }
  }

  async function requestTokens(form) {
    const response = await request(`${issuer}/api/accounts/oauth/token`, { method: 'POST', body: new URLSearchParams({ ...form, resource: RESOURCE }) });
    const body = await response.json().catch(() => ({}));
    if (response.ok) return body;
    const code = typeof body.error === 'string' ? body.error : body.error?.code;
    throw Object.assign(new Error(`ChatGPT sign-in failed (${code ?? `HTTP ${response.status}`})`), { code });
  }

  // Opens the browser and resolves with the parameters OpenAI sends back.
  async function askInBrowser(parameters) {
    const server = http.createServer();
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The sign-in timed out. Try again')), signInTimeoutMs);
      cancelSignIn = () => reject(new Error('The sign-in was stopped'));
      server.on('request', (incoming, response) => {
        const url = new URL(incoming.url, 'http://127.0.0.1');
        if (url.pathname !== CALLBACK_PATH) {
          response.writeHead(404).end();
          return;
        }
        const values = Object.fromEntries(url.searchParams);
        const good = values.state === parameters.state && !values.error;
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', connection: 'close' });
        response.end(good
          ? page('Go back to Cheetah', 'It is finishing the sign-in. You can close this tab.')
          : page('Cheetah is not connected', 'Close this tab and try again in Cheetah.'));
        response.on('close', () => { clearTimeout(timer); resolve(values); });
      });
      server.once('close', () => clearTimeout(timer));
    });
    reply.catch(() => {}); // handled below; opening the browser may fail first
    try {
      const redirectUri = `http://127.0.0.1:${await listen(server)}${CALLBACK_PATH}`;
      await openExternal(`${issuer}/api/accounts/authorize?${new URLSearchParams({ ...parameters, redirect_uri: redirectUri })}`);
      return { redirectUri, values: await reply };
    } finally {
      server.close();
      server.closeAllConnections();
    }
  }

  // The token came straight from OpenAI over HTTPS, so its signature need not be checked again (OpenID Connect Core 3.1.3.7).
  function checkIdToken(idToken, { clientId, nonce }) {
    let claims;
    try {
      claims = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString());
    } catch {
      throw new Error(MISMATCH);
    }
    const meantForUs = [claims.aud].flat().includes(clientId);
    if (claims.iss !== issuer || !meantForUs || claims.nonce !== nonce || !(claims.exp * 1000 > Date.now())) throw new Error(MISMATCH);
    return claims;
  }

  async function signIn() {
    cancelSignIn();
    if (!record.hostId) update({ ...record, hostId: `urn:uuid:${crypto.randomUUID()}` });
    const { clientId: known, hostId, askForPlan } = record;
    const verifier = random();
    const state = random();
    const nonce = random();
    const { redirectUri, values } = await askInBrowser({
      client_id: known ?? FIRST_TIME_CLIENT,
      ...(!known && { agent_name_hint: 'Cheetah' }),
      ...(askForPlan && { prompt: 'consent' }),
      ext_agent_host_id: hostId,
      response_type: 'code',
      scope: SCOPE,
      resource: RESOURCE,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    });

    if (values.state !== state) throw new Error(MISMATCH);
    if (values.error === 'access_denied') throw new Error('The sign-in was cancelled');
    if (values.error) {
      update({ hostId }); // the saved registration may be the problem, so register again next time
      throw new Error(`ChatGPT sign-in failed (${values.error})`);
    }
    if (known && values.client_id && values.client_id !== known) throw new Error(MISMATCH);
    const clientId = known ?? values.client_id;
    if (!clientId || clientId === FIRST_TIME_CLIENT) throw new Error('ChatGPT did not finish setting up Cheetah. Try again');
    update({ ...record, clientId });

    const tokens = await requestTokens({
      grant_type: 'authorization_code', client_id: clientId, code: values.code, code_verifier: verifier, redirect_uri: redirectUri,
    });
    const claims = checkIdToken(tokens.id_token, { clientId, nonce });
    if (!tokens.scope?.split(' ').includes(PLAN_SCOPE)) {
      update({ ...registration(record), askForPlan: true });
      throw new Error('Cheetah was not allowed to use your ChatGPT plan. Sign in again and allow it');
    }
    update({
      ...registration(record),
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiresAt: now() + tokens.expires_in * 1000,
      renewedAt: now(),
      email: claims.email,
    });
  }

  // OpenAI replaces the refresh token every time, so two renewals must never run at once.
  function refresh() {
    refreshing ??= (async () => {
      const used = record.refreshToken;
      try {
        const tokens = await requestTokens({ grant_type: 'refresh_token', client_id: record.clientId, refresh_token: used });
        if (record.refreshToken !== used) return; // signed out or in again meanwhile
        update({
          ...record,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? used,
          expiresAt: now() + tokens.expires_in * 1000,
          renewedAt: now(),
        });
      } catch (error) {
        if (!DEAD_SIGN_IN.has(error.code)) throw error;
        if (record.refreshToken === used) update(registration(record));
        throw new Error('Your ChatGPT sign-in has ended. Sign in again');
      }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  async function token() {
    if (!record.refreshToken) throw new Error('Sign in with ChatGPT first');
    const left = record.expiresAt - now();
    if (left < NEARLY_EXPIRED_MS) await refresh();
    else if (left < RENEW_EARLY_MS) refresh().catch(() => {}); // still valid; the next call tries again
    return record.accessToken;
  }

  // For when OpenAI turns down a token that should still work. Resolves with whether a retry is worthwhile.
  async function renew() {
    if (!record.refreshToken) return false;
    if (now() - record.renewedAt < JUST_RENEWED_MS) {
      update(registration(record)); // even a new token is turned down, so only signing in again can help
      return false;
    }
    return refresh().then(() => true, () => false);
  }

  async function signOut() {
    const { refreshToken, clientId } = record;
    update(registration(record));
    if (!refreshToken) return true;
    try {
      const { revocation_endpoint: endpoint } = await (await request(`${issuer}/.well-known/openid-configuration`)).json();
      const body = new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token', client_id: clientId });
      return (await request(endpoint, { method: 'POST', body })).ok;
    } catch {
      return false;
    }
  }

  async function model() {
    const response = await request(`${api}/models`, { headers: { authorization: `Bearer ${await token()}` } });
    if (response.status === 401) {
      throw Object.assign(new Error('ChatGPT no longer accepts this sign-in. Sign in again'), { code: 'subscription_sharing_invalid_user' });
    }
    if (!response.ok) throw new Error(`ChatGPT did not list its models (HTTP ${response.status})`);
    const { models = [] } = await response.json();
    const slugs = models.filter((entry) => entry.visibility === 'list').map((entry) => entry.slug);
    if (!slugs.length) throw new Error('Your ChatGPT account has no models Cheetah can use');
    return FASTEST_FIRST.find((slug) => slugs.includes(slug)) ?? slugs[0];
  }

  return {
    signIn, cancelSignIn: () => cancelSignIn(), signOut, renew, token, model, signedIn: () => Boolean(record.refreshToken), email: () => record.email ?? null,
  };
}

module.exports = { createChatGPT };
