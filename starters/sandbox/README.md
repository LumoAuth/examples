# Sandbox organization

A short-lived organization for a test run, created and removed from the terminal or from CI.

## What you get

- An organization for tests that removes itself after its lifespan ends. It holds an administrator role, the application **Starter App** and no person.
- A dedicated API key that `lumo dev start` saves locally so that `lumo --org <slug>` works without extra setup.
- `sandbox.sh`, a POSIX shell script that creates a sandbox, verifies it, seeds a test user and application, and stops it on exit.
- `pr-preview.yml`, a GitHub Actions workflow that creates a sandbox for each pull request, runs a seed script and tests, and removes it on close.

## Create it

Sandboxes need the add-on **Developer sandboxes** for your organization. Check the [plans matrix](https://docs.lumoauth.dev/pricing-matrix) first.

Install the [lumo CLI](https://docs.lumoauth.dev/cli/install) and `jq`. Sign in with `lumo login --org acme-corp`, or export `LUMO_ORG` and `LUMO_API_KEY`.

Run the commands directly from a terminal:

```bash
lumo dev start --name pr-142 --ttl-hours 24
lumo dev list
lumo dev stop <slug>
```

Or run the lifecycle script from the root of the examples repository:

```bash
sh starters/sandbox/sandbox.sh
```

Set `KEEP_SANDBOX=1` when you want to keep the sandbox running after the script finishes. Run `lumo dev stop <slug>` when you are done.

To run sandboxes on pull requests, copy `pr-preview.yml` to `.github/workflows/pr-preview.yml`. In GitHub, open **Settings**, **Secrets and variables**, **Actions**. Add the secret `LUMOAUTH_API_KEY`, and the variables `LUMOAUTH_ORG_ID` and `LUMOAUTH_URL`. The workflow stops an earlier sandbox of the pull request before it starts a new one. It skips pull requests from forks, because GitHub gives them no secrets.

## Settings

`sandbox.sh` reads the `LUMO_*` variables of the CLI and falls back to `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY`. The GitHub Actions workflow reads `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID`, and `LUMOAUTH_API_KEY` from repository variables and secrets.

| Variable | Value |
|---|---|
| `LUMO_BASE_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_ORG` | Your organization, for example `acme-corp`. |
| `LUMO_API_KEY` | Optional after `lumo login`. Required in CI: an API key (`lmk_...`) of your organization with the `admin:settings:read` and `admin:settings:write` scopes. |
| `SANDBOX_NAME` | Optional. Label that becomes part of the generated sandbox slug. Default: `pr-142`. |
| `SANDBOX_TTL_HOURS` | Optional. Sandbox lifespan in hours, from `1` to `168`. A larger value counts as `168`. Default: `24`. |
| `KEEP_SANDBOX` | Optional. Set to `1` to skip `lumo dev stop` on exit so that you can inspect the sandbox. Default: `0`. |

## Files

| File | What it does |
|---|---|
| `sandbox.sh` | Shell script (`#!/bin/sh`) that starts a sandbox organization, verifies it, creates a test user and application, and stops it on exit. |
| `pr-preview.yml` | GitHub Actions workflow that starts a sandbox for a pull request, runs a seed script and tests, and stops it on close. |
| `.env.example` | Template for the environment variables of the CLI and the sandbox. |

## Next steps

- Read the CLI reference for `lumo dev` in [the LumoAuth docs](https://docs.lumoauth.dev/cli/dev).
