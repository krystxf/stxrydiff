# stxrydiff

Lets the [storydiff](https://github.com/krystxf/storydiff) action comment under its own name and icon
instead of `github-actions`. It is one function on Vercel that swaps tokens:

1. A GitHub Actions job asks GitHub for a signed proof of the repository it runs in (an
   [OIDC token](https://docs.github.com/en/actions/concepts/security/openid-connect), which needs
   `id-token: write`), made for the audience `stxrydiff`.
2. It sends the proof to `POST /api/token`.
3. The function checks GitHub's signature, and answers with a token of the GitHub App: for that one
   repository, for an hour, to write to pull requests (comments, but also reviews) and commit statuses, and
   to read code and artifacts.

It stores nothing, and sees no code and no screenshots.

## Use

```bash
proof=$(curl -sf -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=stxrydiff" | jq -r .value) || proof=
token=$(curl -sf -X POST -H "Authorization: Bearer $proof" https://stxrydiff.vercel.app/api/token | jq -r .token) || token=
[ -z "$token" ] || echo "::add-mask::$token"
```

| Status | Body                    | When                                                                        |
| ------ | ----------------------- | --------------------------------------------------------------------------- |
| `200`  | `{ token, expires_at }` | The app is installed on the job's repository                                |
| `401`  | `{ error }`             | The proof is not GitHub's, not for us, too old or of a job on another event |
| `404`  | `{ error }`             | The app is not installed on the job's repository                            |
| `500`  | not JSON                | Anything else: the app is suspended or lacks a permission, or GitHub fails  |

On anything but `200` the lines above leave `$token` empty: go on with the workflow's own token.

Only jobs that run on `pull_request` and `issue_comment` get a token. GitHub gives a `pull_request` run from a
fork no proof, so its job keeps the workflow's own token.

## Set up

1. Make a GitHub App without a webhook, with these repository permissions: Actions and Contents read,
   Pull requests and Commit statuses write.
2. In the Vercel project set `APP_ID`, and `APP_PRIVATE_KEY` (the whole `.pem` file, as a sensitive variable),
   for Production only.
3. Deploy, and install the app on a repository.
4. In the project's Firewall limit `/api/token` to 30 requests a minute for each IP address: a proof can be
   sent again until it expires, and every call counts against the app's limits at GitHub. This slows one
   sender down, not one with many addresses.
5. Switch on Dependabot alerts for this repository: the signature check of `jose` is all that guards the
   tokens. A push to `main` is deployed; a ruleset that asks for a pull request there is optional.

**The private key is the one secret here.** Whoever has it can read the code and artifacts of every
repository that has the app, private ones too, and write to its pull requests and statuses. If it leaks,
delete it in the app's settings: tokens can no longer be made with it.

Every step of a job with `id-token: write` can ask for the proof, so any code that the job runs, a dependency
of your build included, can get this token. It can do more than the workflow's own token:

- It can open, close and approve pull requests. The workflow's own token can open and approve them only where
  the settings of the repository allow it.
- What it writes starts other workflows.
- It works for an hour, also after the job.

So a status or an approval by the app does not prove that storydiff made it.

## Develop

```bash
pnpm install
pnpm typecheck
pnpm test
```
