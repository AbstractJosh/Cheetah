const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { once } = require('node:events');
const { createChatGPT } = require('../src/chatgpt');

const SCOPE = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const hash = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');

// A local stand-in for OpenAI's sign-in and API servers. `rules` lets a test make it misbehave.
async function fakeOpenAI(t, rules = {}) {
  const calls = { token: [], revoke: [], models: [] };
  const authorizations = new Map(); // code -> authorize parameters
  let issued = 0;

  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (data) => { body += data; }).on('end', () => {
      const send = (status, value) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      const form = Object.fromEntries(new URLSearchParams(body));
      if (request.url === '/api/accounts/oauth/token') {
        calls.token.push(form);
        if (rules.token) {
          const reply = rules.token(form);
          if (reply === 'drop') return request.socket.destroy();
          if (reply) return send(...reply);
        }
        const asked = authorizations.get(form.code);
        if (form.grant_type === 'authorization_code' && hash(form.code_verifier) !== asked?.code_challenge) {
          return send(400, { error: 'invalid_grant' });
        }
        issued++;
        const claims = {
          iss: base, aud: form.client_id, exp: Date.now() / 1000 + 3600, nonce: asked?.nonce, email: 'friend@example.com', ...rules.claims,
        };
        return send(200, {
          access_token: `access-${issued}`,
          refresh_token: `refresh-${issued}`,
          id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`,
          expires_in: 3600,
          scope: rules.scope ?? SCOPE,
        });
      }
      if (request.url === '/.well-known/openid-configuration') return send(200, { revocation_endpoint: `${base}/revoke` });
      if (request.url === '/revoke') {
        calls.revoke.push(form);
        return rules.revokeFails ? send(503, {}) : send(200, {});
      }
      if (request.url === '/v1/models') {
        calls.models.push(request.headers.authorization);
        return send(rules.modelsStatus ?? 200, { models: rules.models ?? [] });
      }
      return send(404, {});
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { base, calls, authorizations };
}

async function setup(t, { rules, record = null, callback = {} } = {}) {
  const openai = await fakeOpenAI(t, rules);
  const state = { record, opened: [], page: null, now: 1_000_000, savedBeforeOpen: null };
  const chatgpt = createChatGPT({
    load: () => state.record,
    save: (next) => { state.record = structuredClone(next); },
    now: () => state.now,
    issuer: openai.base,
    api: `${openai.base}/v1`,
    // Plays the user approving in the browser.
    openExternal: async (address) => {
      state.savedBeforeOpen = structuredClone(state.record);
      const asked = Object.fromEntries(new URL(address).searchParams);
      state.opened.push({ address: address.split('?')[0], ...asked });
      openai.authorizations.set('the-code', asked);
      const first = asked.client_id === 'dynamic_agent_client';
      const reply = { code: 'the-code', state: asked.state, ...(first && { client_id: 'oaiapp_issued' }), ...callback };
      for (const key of Object.keys(reply)) if (reply[key] === undefined) delete reply[key];
      const response = await fetch(`${asked.redirect_uri}?${new URLSearchParams(reply)}`);
      state.page = await response.text();
    },
  });
  return { chatgpt, state, ...openai };
}

const SIGNED_IN = { hostId: 'urn:uuid:host', clientId: 'oaiapp_issued', accessToken: 'old', refreshToken: 'refresh-old', expiresAt: 1_000_000 + 3_600_000, email: 'friend@example.com' };

test('first sign-in registers Cheetah and saves the sign-in', async (t) => {
  const { chatgpt, state, base, calls } = await setup(t);
  assert.equal(chatgpt.signedIn(), false);
  await chatgpt.signIn();

  const [asked] = state.opened;
  assert.equal(asked.address, `${base}/api/accounts/authorize`);
  assert.equal(asked.client_id, 'dynamic_agent_client');
  assert.equal(asked.agent_name_hint, 'Cheetah');
  assert.match(asked.ext_agent_host_id, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.match(asked.redirect_uri, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.equal(asked.scope, SCOPE);
  assert.equal(asked.resource, 'https://api.openai.com/v1');
  assert.equal(asked.response_type, 'code');
  assert.equal(asked.code_challenge_method, 'S256');
  assert.equal(state.savedBeforeOpen.hostId, asked.ext_agent_host_id, 'the host ID is saved before the browser opens');

  const [exchange] = calls.token;
  assert.equal(exchange.client_id, 'oaiapp_issued');
  assert.equal(exchange.redirect_uri, asked.redirect_uri);
  assert.equal(exchange.resource, 'https://api.openai.com/v1');
  assert.equal(chatgpt.signedIn(), true);
  assert.equal(chatgpt.email(), 'friend@example.com');
  assert.equal(await chatgpt.token(), 'access-1');
  assert.match(state.page, /Go back to Cheetah/);
});

test('signing in again reuses the same registration', async (t) => {
  const { chatgpt, state, calls } = await setup(t, { record: { hostId: 'urn:uuid:host', clientId: 'oaiapp_issued' } });
  await chatgpt.signIn();
  assert.equal(state.opened[0].client_id, 'oaiapp_issued');
  assert.equal(state.opened[0].ext_agent_host_id, 'urn:uuid:host');
  assert.equal(state.opened[0].agent_name_hint, undefined);
  assert.equal(calls.token[0].client_id, 'oaiapp_issued');
});

for (const [name, options, message] of [
  ['a reply meant for another request', { callback: { state: 'forged' } }, /did not match/],
  ['a different app ID on a repeat sign-in', { record: { hostId: 'h', clientId: 'oaiapp_issued' }, callback: { client_id: 'other' } }, /did not match/],
  ['a registration without an app ID', { callback: { client_id: undefined } }, /did not finish/],
  ['a reused sign-in proof', { rules: { claims: { nonce: 'old' } } }, /did not match/],
  ['a proof issued for another app', { rules: { claims: { aud: 'other' } } }, /did not match/],
  ['pressing cancel', { callback: { error: 'access_denied', code: undefined } }, /cancelled/],
  ['not allowing plan use', { rules: { scope: 'openid profile email' } }, /not allowed to use your ChatGPT plan/],
]) {
  test(`sign-in is refused for ${name}`, async (t) => {
    const { chatgpt, state } = await setup(t, options);
    await assert.rejects(chatgpt.signIn(), message);
    assert.equal(chatgpt.signedIn(), false);
    assert.equal(state.record.accessToken, undefined);
    assert.equal(state.record.refreshToken, undefined);
    await assert.rejects(fetch(state.opened[0].redirect_uri), 'the local listener is closed');
  });
}

test('after refusing plan use, the next sign-in asks for it again', async (t) => {
  const rules = { scope: 'openid profile email' };
  const { chatgpt, state } = await setup(t, { rules });
  await assert.rejects(chatgpt.signIn());
  rules.scope = SCOPE;
  await chatgpt.signIn();
  assert.equal(state.opened[1].prompt, 'consent');
  assert.equal(chatgpt.signedIn(), true);
});

test('a registration OpenAI no longer accepts is replaced on the next try', async (t) => {
  const callback = { error: 'invalid_client', code: undefined };
  const { chatgpt, state } = await setup(t, { record: { hostId: 'h', clientId: 'oaiapp_gone' }, callback });
  await assert.rejects(chatgpt.signIn(), /invalid_client/);
  assert.equal(state.record.clientId, undefined);
  assert.equal(state.record.hostId, 'h');
});

test('a fresh sign-in is used without asking OpenAI again', async (t) => {
  const { chatgpt, calls } = await setup(t, { record: SIGNED_IN });
  assert.equal(await chatgpt.token(), 'old');
  assert.equal(calls.token.length, 0);
});

test('renewing ahead of time does not make a question wait', async (t) => {
  const { chatgpt, state, calls } = await setup(t, { record: { ...SIGNED_IN, expiresAt: 1_000_000 + 5 * 60_000 } });
  assert.equal(await chatgpt.token(), 'old');
  while (state.record.accessToken === 'old') await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(calls.token.length, 1);
  assert.equal(await chatgpt.token(), 'access-1');
});

test('an expired sign-in is renewed once, even for simultaneous questions', async (t) => {
  const { chatgpt, state, calls } = await setup(t, { record: { ...SIGNED_IN, expiresAt: 0 } });
  assert.deepEqual(await Promise.all([chatgpt.token(), chatgpt.token(), chatgpt.token()]), ['access-1', 'access-1', 'access-1']);
  assert.deepEqual(calls.token, [{
    grant_type: 'refresh_token', client_id: 'oaiapp_issued', refresh_token: 'refresh-old', resource: 'https://api.openai.com/v1',
  }]);
  assert.equal(state.record.refreshToken, 'refresh-1');
});

test('a sign-in ended by OpenAI asks the user to sign in again', async (t) => {
  const { chatgpt, state } = await setup(t, {
    record: { ...SIGNED_IN, expiresAt: 0 },
    rules: { token: () => [400, { error: 'refresh_token_reused' }] },
  });
  await assert.rejects(chatgpt.token(), /Sign in again/);
  assert.equal(chatgpt.signedIn(), false);
  assert.deepEqual(state.record, { hostId: 'urn:uuid:host', clientId: 'oaiapp_issued' });
});

test('a network problem does not sign the user out', async (t) => {
  const { chatgpt, state } = await setup(t, { record: { ...SIGNED_IN, expiresAt: 0 }, rules: { token: () => 'drop' } });
  await assert.rejects(chatgpt.token(), /No connection to ChatGPT/);
  assert.equal(state.record.refreshToken, 'refresh-old');
});

test('using it while signed out says so', async (t) => {
  const { chatgpt } = await setup(t);
  await assert.rejects(chatgpt.token(), /Sign in with ChatGPT first/);
});

test('signing out revokes access and keeps only the registration', async (t) => {
  const { chatgpt, state, calls } = await setup(t, { record: SIGNED_IN });
  assert.equal(await chatgpt.signOut(), true);
  assert.deepEqual(calls.revoke, [{ token: 'refresh-old', token_type_hint: 'refresh_token', client_id: 'oaiapp_issued' }]);
  assert.deepEqual(state.record, { hostId: 'urn:uuid:host', clientId: 'oaiapp_issued' });
});

test('signing out still works on this PC if OpenAI cannot be reached', async (t) => {
  const { chatgpt } = await setup(t, { record: SIGNED_IN, rules: { revokeFails: true } });
  assert.equal(await chatgpt.signOut(), false);
  assert.equal(chatgpt.signedIn(), false);
});

test('an abandoned sign-in stops waiting', async (t) => {
  const { base } = await fakeOpenAI(t);
  let address;
  const chatgpt = createChatGPT({
    load: () => null, save() {}, issuer: base, api: base, signInTimeoutMs: 50, openExternal: async (url) => { address = url; },
  });
  await assert.rejects(chatgpt.signIn(), /timed out/);
  await assert.rejects(fetch(new URL(address).searchParams.get('redirect_uri')));
});

test('leaving the sign-in page stops waiting at once', async (t) => {
  const { base } = await fakeOpenAI(t);
  let address;
  const opened = Promise.withResolvers();
  const chatgpt = createChatGPT({
    load: () => null, save() {}, issuer: base, api: base, openExternal: async (url) => { address = url; opened.resolve(); },
  });
  chatgpt.cancelSignIn(); // nothing to stop yet
  const signingIn = assert.rejects(chatgpt.signIn(), /was stopped/);
  await opened.promise;
  chatgpt.cancelSignIn();
  await signingIn;
  await assert.rejects(fetch(new URL(address).searchParams.get('redirect_uri')));
});

test('the page shown in the browser says what to do next', async (t) => {
  const good = await setup(t);
  await good.chatgpt.signIn();
  assert.match(good.state.page, /<svg/);
  assert.match(good.state.page, /Go back to Cheetah/);
  const bad = await setup(t, { callback: { error: 'access_denied<script>', code: undefined } });
  await assert.rejects(bad.chatgpt.signIn());
  assert.match(bad.state.page, /not connected/);
  assert.ok(!bad.state.page.includes('<script'), 'nothing from the address ends up in the page');
});

test('clicking sign in twice keeps only the newest attempt', async (t) => {
  const { base } = await fakeOpenAI(t);
  const chatgpt = createChatGPT({ load: () => null, save() {}, issuer: base, api: base, signInTimeoutMs: 200, openExternal: async () => {} });
  const first = assert.rejects(chatgpt.signIn(), /was stopped/);
  const second = assert.rejects(chatgpt.signIn(), /timed out/);
  await Promise.all([first, second]);
});

for (const [name, slugs, expected] of [
  ['the small fast one', ['gpt-6.3-astra', 'gpt-6-luna'], 'gpt-6-luna'],
  ['the next fastest', ['gpt-6.3-astra', 'gpt-6.1-terra'], 'gpt-6.1-terra'],
  ['whatever the plan offers first', ['new-model', 'other-model'], 'new-model'],
]) {
  test(`the model used is ${name}`, async (t) => {
    const models = [{ slug: 'hidden', visibility: 'hide' }, ...slugs.map((slug) => ({ slug, visibility: 'list' }))];
    const { chatgpt, calls } = await setup(t, { record: SIGNED_IN, rules: { models } });
    assert.equal(await chatgpt.model(), expected);
    assert.deepEqual(calls.models, ['Bearer old']);
  });
}

test('an account without models gets a clear message', async (t) => {
  const { chatgpt } = await setup(t, { record: SIGNED_IN });
  await assert.rejects(chatgpt.model(), /no models/);
});

test('a rejected sign-in is renewed once, then given up so the button comes back', async (t) => {
  const { chatgpt, state, calls } = await setup(t, { record: { ...SIGNED_IN, renewedAt: 0 } });
  assert.equal(await chatgpt.renew(), true);
  assert.equal(calls.token.length, 1);
  assert.equal(await chatgpt.token(), 'access-1');
  assert.equal(await chatgpt.renew(), false, 'a brand new token was rejected too');
  assert.equal(calls.token.length, 1);
  assert.equal(chatgpt.signedIn(), false);
  assert.deepEqual(state.record, { hostId: 'urn:uuid:host', clientId: 'oaiapp_issued' });
});

test('renewing without internet keeps the sign-in', async (t) => {
  const { chatgpt } = await setup(t, { record: { ...SIGNED_IN, renewedAt: 0 }, rules: { token: () => 'drop' } });
  assert.equal(await chatgpt.renew(), false);
  assert.equal(chatgpt.signedIn(), true);
});

test('a rejected sign-in while listing models says to sign in again', async (t) => {
  const { chatgpt } = await setup(t, { record: SIGNED_IN, rules: { modelsStatus: 401 } });
  await assert.rejects(chatgpt.model(), { code: 'subscription_sharing_invalid_user', message: 'ChatGPT no longer accepts this sign-in. Sign in again' });
});

test('all requests go through the network code it is given', async () => {
  const asked = [];
  const chatgpt = createChatGPT({
    load: () => SIGNED_IN, save() {}, openExternal() {}, now: () => 1_000_000,
    fetch: async (url) => { asked.push(url); return Response.json({ models: [{ slug: 'a', visibility: 'list' }] }); },
  });
  assert.equal(await chatgpt.model(), 'a');
  assert.deepEqual(asked, ['https://api.openai.com/v1/models']);
});
