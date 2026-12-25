# stxrydiff

Lets the [storydiff](https://github.com/krystxf/storydiff) action comment under its own name and icon
instead of `github-actions`. It is one function on Vercel that swaps tokens:

1. A GitHub Actions job asks GitHub for a signed proof of the repository it runs in (an
   [OIDC token](https://docs.github.com/en/actions/concepts/security/openid-connect), which needs
   `id-token: write`), made for the audience `stxrydiff`.
2. It sends the proof to `POST /api/token`.
3. The function checks GitHub's signature, and answers with a token of the GitHub App: for that one
   repository, for an hour, and only to write comments and statuses and to read code and artifacts.

It stores nothing, and sees no code and no screenshots.

## Use

```bash
proof=$(curl -sf -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=stxrydiff" | jq -r .value)
token=$(curl -sf -X POST -H "Authorization: Bearer $proof" https://stxrydiff.vercel.app/api/token | jq -r .token)
echo "::add-mask::$token"
```

| Status | Body                    | When                                                                        |
| ------ | ----------------------- | --------------------------------------------------------------------------- |
| `200`  | `{ token, expires_at }` | The app is installed on the job's repository                                |
| `401`  | `{ error }`             | The proof is not GitHub's, not for us, too old or of a job on another event |
| `404`  | `{ error }`             | The app is not installed on the job's repository                            |

Only jobs that run on `pull_request` and `issue_comment` get a token. GitHub gives a `pull_request` run from a
fork no proof, so its job keeps the workflow's own token.

## Set up

1. Make a GitHub App without a webhook, with these repository permissions: Actions and Contents read,
   Pull requests and Commit statuses write.
2. In the Vercel project set `APP_ID`, and `APP_PRIVATE_KEY` (the whole `.pem` file, as a sensitive variable),
   for Production only.
3. Deploy, and install the app on a repository.

**The private key is the one secret here.** Whoever has it can comment and set statuses in every repository
that has the app. If it leaks, delete it in the app's settings: tokens can no longer be made with it.

Every step of a job with `id-token: write` can ask for the proof, so code that the job runs can get this token
too. It can do no more than the workflow's own token with the same permissions.

## Develop

```bash
pnpm install
pnpm typecheck
pnpm test
```
