import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, beforeEach, it, mock } from 'node:test';

import { exportJWK, SignJWT } from 'jose';

import { POST } from '../api/token.ts';

const github = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });
const app = generateKeyPairSync('rsa', { modulusLength: 2048 });

type Asked = { path: string; body: unknown };
let asked: Asked[] = [];
let isInstalled = true;
let outage: (() => Response) | undefined;

beforeEach(() => {
  asked = [];
  isInstalled = true;
  outage = undefined;
  process.env.APP_ID = '1';
  // As GitHub gives it: PKCS #1.
  process.env.APP_PRIVATE_KEY = app.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const { host, pathname: path } = new URL(input);
    if (host === 'token.actions.githubusercontent.com') {
      if (outage) return outage();
      return Response.json({ keys: [{ ...(await exportJWK(github.publicKey)), kid: 'k', alg: 'RS256', use: 'sig' }] });
    }
    asked.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (path === '/repos/acme/app/installation') {
      return isInstalled ? Response.json({ id: 5 }) : Response.json({ message: 'Not Found' }, { status: 404 });
    }
    return Response.json({ token: 'ghs_x', expires_at: '2030-01-01T00:00:00Z' }, { status: 201 });
  });
});
afterEach(() => mock.restoreAll());

type Proof = { audience?: string; issuer?: string; expires?: string; key?: typeof github.privateKey; claims?: Record<string, unknown> };
const ask = async ({ audience, issuer, expires, key, claims }: Proof = {}): Promise<Response> => {
  const proof = await new SignJWT({ repository: 'acme/app', repository_id: '42', event_name: 'pull_request', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k' })
    .setIssuer(issuer ?? 'https://token.actions.githubusercontent.com')
    .setAudience(audience ?? 'stxrydiff')
    .setExpirationTime(expires ?? '5 minutes')
    .sign(key ?? github.privateKey);
  return POST(new Request('https://x.test/api/token', { method: 'POST', headers: { authorization: `Bearer ${proof}` } }));
};

// The first test: once the keys are read, they are kept for the tests after it.
it('fails instead of blaming the proof when the keys of GitHub cannot be read', async () => {
  const outages = {
    ERR_JOSE_GENERIC: () => new Response('Unavailable', { status: 503 }),
    ERR_JWKS_INVALID: () => Response.json({ message: 'Unavailable' }),
    ERR_JWKS_TIMEOUT: () => {
      throw new DOMException('Too slow', 'TimeoutError');
    },
  };
  for (const [code, answer] of Object.entries(outages)) {
    outage = answer;
    await assert.rejects(ask(), { code });
  }
});

it('gives a job a token for its own repository, and for comments and statuses only', async () => {
  const response = await ask();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { token: 'ghs_x', expires_at: '2030-01-01T00:00:00Z' });
  assert.deepEqual(asked.at(-1), {
    path: '/app/installations/5/access_tokens',
    body: { repository_ids: [42], permissions: { actions: 'read', contents: 'read', pull_requests: 'write', statuses: 'write' } },
  });
});

it('refuses a proof that GitHub did not sign for it, and asks GitHub for nothing', async () => {
  const refused: Proof[] = [
    { audience: 'sts.amazonaws.com' },
    { issuer: 'https://evil.test' },
    { expires: '1 minute ago' },
    { key: stranger.privateKey },
    { claims: { repository: undefined } },
    { claims: { repository_id: undefined } },
    { claims: { event_name: undefined } },
    { claims: { event_name: 'pull_request_target' } },
  ];
  for (const proof of refused) assert.equal((await ask(proof)).status, 401, Object.keys(proof).join());
  assert.equal((await POST(new Request('https://x.test/api/token', { method: 'POST' }))).status, 401);
  // The public key as the secret of a symmetric signature.
  const secret = new TextEncoder().encode(github.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  const forged = await new SignJWT({ repository: 'acme/app', repository_id: '42' })
    .setProtectedHeader({ alg: 'HS256', kid: 'k' })
    .setIssuer('https://token.actions.githubusercontent.com')
    .setAudience('stxrydiff')
    .setExpirationTime('5 minutes')
    .sign(secret);
  const headers = { authorization: `Bearer ${forged}` };
  assert.equal((await POST(new Request('https://x.test/api/token', { method: 'POST', headers }))).status, 401);
  assert.deepEqual(asked, []);
});

it('gives a job that runs on a comment a token too, and tells a job on another event which ones do', async () => {
  assert.equal((await ask({ claims: { event_name: 'issue_comment' } })).status, 200);
  const refusal = await ask({ claims: { event_name: 'push' } });
  assert.equal(refusal.status, 401);
  assert.match(JSON.stringify(await refusal.json()), /runs on pull_request or issue_comment/);
});

it('says where to install the app when the repository does not have it', async () => {
  isInstalled = false;
  const response = await ask();
  assert.equal(response.status, 404);
  assert.match(JSON.stringify(await response.json()), /not installed on acme\/app: https:\/\/github\.com\/apps\/stxrydiff/);
});
