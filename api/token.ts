// Swaps the proof of a GitHub Actions job (its OIDC token) for a token of the GitHub App, which can write
// to the pull requests and statuses of the repository of that job for an hour. It keeps nothing.

import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/core';
import { RequestError } from '@octokit/request-error';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';

const ISSUER = 'https://token.actions.githubusercontent.com';
const AUDIENCE = 'stxrydiff';
// What storydiff runs on: a release or a `pull_request_target` job that has `id-token: write` gets nothing.
const EVENTS = ['pull_request', 'issue_comment'];
// GitHub's keys could not be read, which is no fault of the proof.
const OUTAGES = ['ERR_JOSE_GENERIC', 'ERR_JWKS_INVALID', 'ERR_JWKS_TIMEOUT'];
const githubKeys = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));

const answer = (status: number, body: object): Response => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** The repository that the job runs in, as GitHub signed it; undefined when the proof is not GitHub's, not for us or of another event. */
async function repositoryOf(proof: string): Promise<{ owner: string; repo: string; id: number } | undefined> {
  try {
    const { payload } = await jwtVerify(proof, githubKeys, { issuer: ISSUER, audience: AUDIENCE, requiredClaims: ['exp'] });
    const [owner, repo] = String(payload.repository).split('/');
    const id = Number(payload.repository_id);
    return owner && repo && Number.isSafeInteger(id) && EVENTS.includes(String(payload.event_name)) ? { owner, repo, id } : undefined;
  } catch (error) {
    if (error instanceof errors.JOSEError && !OUTAGES.includes(error.code)) return undefined;
    throw error;
  }
}

export async function POST(request: Request): Promise<Response> {
  const job = await repositoryOf(request.headers.get('authorization')?.replace(/^Bearer /i, '') ?? '');
  if (!job) {
    const error = `Send the OIDC token of a GitHub Actions job that runs on ${EVENTS.join(' or ')}, made for the audience "${AUDIENCE}".`;
    return answer(401, { error });
  }

  const { owner, repo, id } = job;
  const { APP_ID: appId, APP_PRIVATE_KEY: privateKey } = process.env;
  const app = new Octokit({ authStrategy: createAppAuth, auth: { appId, privateKey } });
  try {
    const installation = await app.request('GET /repos/{owner}/{repo}/installation', { owner, repo });
    const { data } = await app.request('POST /app/installations/{installation_id}/access_tokens', {
      installation_id: installation.data.id,
      // By its id: a name can go to another repository.
      repository_ids: [id],
      permissions: { actions: 'read', contents: 'read', pull_requests: 'write', statuses: 'write' },
    });
    return answer(200, { token: data.token, expires_at: data.expires_at });
  } catch (error) {
    if (!(error instanceof RequestError && error.status === 404)) throw error;
    return answer(404, { error: `The app is not installed on ${owner}/${repo}: https://github.com/apps/stxrydiff/installations/new` });
  }
}
