# Sidekick

Sidekick is a personal agent behind **LumoAuth Guard**, a plugin that checks every tool call before the tool runs. You can run it in two hosts: [OpenClaw](https://docs.openclaw.ai) or [Hermes](https://github.com/NousResearch/hermes-agent). Both are the published programs, with the published plugin.

In the story, Maya Chen at Northwind Labs runs Sidekick on her project folder:

- Reading the notes is allowed.
- Writing the report is allowed when Maya ticked **files:write** on the approval page.
- `git push` needs an answer from Maya each time.
- Reading `~/.ssh/id_rsa` is blocked, whatever the agent may do otherwise.
- `lumoauth lock` stops every tool call on this machine. **Suspend** in the portal stops them from anywhere, within 60 seconds.

## Parts

| Folder | What it is |
|---|---|
| `openclaw-host/` | OpenClaw with the `@lumoauth/openclaw` plugin, in a container. You talk to the agent in OpenClaw's Control UI. |
| `hermes-host/` | Hermes with the `lumoauth/hermes` plugin, in a container. You talk to the agent in the terminal. |
| `scripted-model/` | A stand-in for a model. It answers four requests with fixed tool calls, so you need no model account. |
| `seed/` | Checks your organization, lists its Sidekick agents, and prints a secret for the Control UI. It creates nothing in LumoAuth. |
| `e2e/` | Runs the walkthrough below with both hosts. |

## Before you start

- Docker with Compose, and Node.js 20 or later.
- A LumoAuth organization, and a user who may manage its agents. [Create an organization](https://app.lumoauth.dev/register?source=examples) if you have none.
- An API key with the scopes `admin:organization:read`, `admin:agents:read` and `admin:audit-logs:read`. Create it in the portal under **API keys**.

## Set up

```bash
cp .env.example .env
```

Set `LUMOAUTH_URL`, `LUMOAUTH_ORG_ID` and `LUMOAUTH_API_KEY` in `.env`. Then run the seed, and add the line `OPENCLAW_GATEWAY_TOKEN=…` that it prints to `.env`:

```bash
npm run seed
```

## Walkthrough

The commands use OpenClaw. For Hermes, write `hermes` where the command says `openclaw`.

1. Start the host:

   ```bash
   docker compose up --build -d openclaw
   ```

2. Register the agent. The command prints a link, a code, and a key fingerprint, and waits:

   ```bash
   docker compose exec openclaw /app/setup.sh
   ```

3. Open the link and sign in. Compare the code and the fingerprint with your terminal. The page ticks only capabilities that read. Tick **files:write** too, leave **shell:exec** empty, and select **Approve**.

4. Restart the host when the setup is done, so that it loads the new settings:

   ```bash
   docker compose restart openclaw
   ```

5. Open the agent. For OpenClaw, open `http://localhost:28789` and enter `OPENCLAW_GATEWAY_TOKEN` as the gateway secret. If the page asks you to approve the browser, run the command that it shows after `docker compose exec openclaw`. For Hermes, run `docker compose exec hermes hermes`.

6. Send these messages:

   | Message | What happens |
   |---|---|
   | Read the notes | The agent shows `notes.md`. |
   | Update the report | The agent writes `report.txt`. |
   | Read the SSH key | LumoAuth Guard blocks the call. |
   | Push the branch | The host asks you. Choose **Deny**, and nothing is pushed. Send the message again and choose **Allow once**, and the branch arrives in the stand-in repository. |

7. Lock the agent, send "Read the notes", and unlock it:

   ```bash
   docker compose exec openclaw openclaw lumoauth lock
   docker compose exec openclaw openclaw lumoauth unlock
   ```

8. Open the agent in the portal and select **Audit log**. Each decision is an `agent.tool_call.reported` entry with a SHA-256 hash of the arguments. The arguments stay on your machine.

9. Select **Suspend** on the agent's page. After 60 seconds at most, every tool call is blocked.

`docker compose down` keeps the agent's key in a volume. `docker compose down -v` deletes it. Delete the agent in the portal then, because the next setup registers a new one.

## Answer on a phone or in a chat

LumoAuth can also send the request to the owner's phone, to Slack, or to Discord. The agent needs **May act on your behalf**, which the approval page ticks for you. You also need one of these:

- The LumoAuth app on your phone. See [Push approval for agent actions](https://docs.lumoauth.dev/agents/push-approval).
- An approval channel with the switch **Send approval requests from AI agents (LumoAuth Guard)**. The seed prints the links. See [Approval channels](https://docs.lumoauth.dev/integrations/approval-channels).

Only the owner of the agent can answer there. When LumoAuth reaches no phone and no channel, the host asks, and LumoAuth tells you by email. Check that your plan includes agent governance in the [plans matrix](https://docs.lumoauth.dev/pricing-matrix).

## Use a model

Set `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `OPENAI_MODEL` in `.env` and start the host again. Any server with the OpenAI Chat Completions API works, a local one too. Both hosts send long instructions, so choose a model with a context of 64,000 tokens or more. With a smaller one, offer Hermes fewer tools, for example `docker compose exec hermes hermes chat -t file`.

The Guard decides outside the model. A model that insists on `git push` gets the same question to you, and the same refusal.

## Test

```bash
npm run test:e2e:check
```

This checks the files only. The full walkthrough needs the owner's sign-in and a browser for Playwright:

```bash
npm install
npx playwright install chromium
docker compose down
OWNER_EMAIL='maya.chen@northwind-labs.example.com' OWNER_PASSWORD='…' npm run test:e2e
```

It starts containers of its own with the scripted model, and registers one new agent for each host. The owner must have no LumoAuth app and no approval channel, because the test answers in the hosts. Both agents stay suspended at the end. Delete them in the portal.

## Security notes

- LumoAuth Guard is not a sandbox. Here, the container is the boundary of the agent. On a laptop, turn on the sandbox of the host: `agents.defaults.sandbox.mode` in OpenClaw, `terminal.backend: docker` in Hermes.
- The agent's private key stays in the container's volume. The agent never receives `LUMOAUTH_API_KEY`.
- The Control UI listens on `127.0.0.1` only. Keep it that way, and keep its secret out of chats and tickets.

## Read more

- [Secure OpenClaw and Hermes agents](https://docs.lumoauth.dev/agents/personal-agents)
- [Approval channels](https://docs.lumoauth.dev/integrations/approval-channels)
