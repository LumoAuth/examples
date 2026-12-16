# LumoAuth CLI Starter

Install the `lumo` command line, sign in, check your setup, and run non-interactive CI scripts.

## What you get

- `quickstart.sh`: an interactive script that signs in with `lumo login`, checks the session, lists resources, and scaffolds a Next.js app.
- `ci-setup.sh`: a non-interactive script that uses `LUMO_API_KEY`, runs `lumo doctor`, and prints applications, users, and agents as JSON.
- `lumo whoami` and `lumo doctor`: commands that show which credential is active and check connectivity and scopes.
- `lumo init`: a command that creates a project for Next.js, Express, FastAPI, or Go.
- `.env.example`: the environment variables that both scripts read.

## Install

Install `lumo` with Homebrew on macOS or Linux:

```bash
brew install lumoauth/tap/lumo
```

On Linux or macOS without Homebrew, run the install script instead:

```bash
curl -fsSL https://raw.githubusercontent.com/LumoAuth/cli/main/install.sh | sh
```

The script puts `lumo` into `~/.local/bin`. Open a new terminal afterwards, so that the shell finds it.

The [install guide](https://docs.lumoauth.dev/cli/install) lists Scoop, winget, release archives, and `go install`.

### The first sign-in

The first `lumo login` of an organization fails with `invalid_scope`. It creates the application of the CLI, and an administrator must allow the scope `admin` on it once:

1. In the portal, open **Applications** and the tab **Provided by LumoAuth**.
2. Open **LumoAuth CLI (first-party)**, then its tab **Configuration**.
3. Add `admin` to the scopes, and click **Save scopes**.
4. Run `lumo login` again. Open the address that it prints, and approve.

## Run it

### Interactive workstation flow

Sign in through the browser, run `lumo whoami` and `lumo doctor`, list resources, and scaffold a Next.js project:

```bash
LUMO_ORG=acme-corp sh quickstart.sh
```

Set `LUMO_BASE_URL=https://eu.app.lumoauth.dev` for the EU region, or omit `LUMO_ORG` to answer prompts interactively.

### Non-interactive CI flow

Create an organization API key in the portal under **Developer tools**, **API keys**. Grant it `admin:settings:read`, `admin:clients:read`, `admin:users:read`, and `admin:agents:read`. Then run:

```bash
LUMO_ORG=acme-corp LUMO_API_KEY=lmk_... sh ci-setup.sh
```

Or run from the root of the examples repository:

```bash
cd starters/lumo-cli
# Interactive workstation setup:
LUMO_ORG=acme-corp sh quickstart.sh

# Non-interactive CI check with an API key:
LUMO_ORG=acme-corp LUMO_API_KEY=lmk_... sh ci-setup.sh
```

The script prints the email addresses of your users. Do not run it where the public can read the log.

## Settings

Interactive commands use the token that `lumo login` stores in `~/.lumoauth/credentials.yaml`. Scripts and CI pipelines use `LUMO_API_KEY`, `LUMO_ORG`, and `LUMO_BASE_URL` instead.

| Variable | Value |
|---|---|
| `LUMO_ORG` | Your organization slug, for example `acme-corp`. Optional in `quickstart.sh`, where `lumo login` prompts if omitted; required in `ci-setup.sh`. |
| `LUMO_BASE_URL` | Optional. The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMO_API_KEY` | An API key of your organization (`lmk_...`) for `ci-setup.sh`, scripts, and CI. Not needed after `lumo login`. Grant `admin:settings:read`, `admin:clients:read`, `admin:users:read`, and `admin:agents:read`. |
| `APP_DIR` | Optional. The target folder for `lumo init --framework next` in `quickstart.sh`. Default: `./my-next-app`. |

## Files

| File | What it does |
|---|---|
| `quickstart.sh` | Interactive script that runs `lumo login`, `lumo whoami`, and `lumo doctor`, lists apps, users, and agents, and scaffolds a Next.js project. |
| `ci-setup.sh` | Non-interactive script that authenticates with `LUMO_API_KEY`, runs `lumo doctor`, and lists apps, users, and agents as JSON. |
| `.env.example` | Template of the environment variables that both scripts read. |

## Next steps

- Read the [CLI overview](https://docs.lumoauth.dev/cli) for all resource commands, output formats, and exit codes.
- Read the [authentication guide for the CLI](https://docs.lumoauth.dev/cli/auth) for scopes, profiles, and credential precedence.
- Read the [`lumo init` guide](https://docs.lumoauth.dev/cli/init) to scaffold Next.js, Express, FastAPI, or Go projects. The Go project needs a newer SDK first: see [the Go starter](../go/).
