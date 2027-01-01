# LangGraph agent with three answers

A LangGraph agent whose tool calls are checked by LumoAuth Guard. One call is allowed, one is blocked, and one asks a person and runs after the approval.

```text
START -> model --tool call--> tools -> model -> ... -> END
                                |
                     LumoAuth Guard decides each call:
                     allowed, blocked, or ask a person
```

The Guard is inside each wrapped tool, so the graph has no extra node for the check.

## What you get

| Tool | What it does | Answer | Why |
|---|---|---|---|
| `look_up_invoice` | Reads an invoice | Allowed | The agent holds `tier:read` |
| `delete_vendor` | Deletes a vendor | Blocked | The agent holds no permission for it |
| `pay_invoice` | Sends a payment | Ask a person | The agent's owner approves or denies this one call |

- An agent that is enrolled by code. No client secret and no API key go into a file.
- A LangGraph graph with a model node and a tool node. `guard.tools([...])` wraps the three tools.
- A scripted model that selects the three calls in order, so the program runs without a model key.
- A real model when `OPENAI_API_KEY` is set.

## Create it

You need Python 3.11 or later and a LumoAuth organization. Install the dependencies:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Set the Guard up once. Use the address of your own portal:

```bash
.venv/bin/python -m lumoauth.guard setup \
  --url https://app.lumoauth.dev/orgs/acme-corp/portal \
  --approvals lumoauth --name "Payments agent" --yes
```

The command prints a link, a code and a key fingerprint. Open the link, sign in, check the fingerprint, and click **Approve**. Leave the list of capabilities as it is: only `tier:read` is ticked. You become the owner of the agent.

The command stores the enrollment and a private key under `~/.lumoauth`, for your user only. It ends with a self-test of three probe tools:

```text
Granted: tier:read
LumoAuth Guard: approvals are asked with a LumoAuth approval request to the agent's owner.
1. Allowed:  get_selftest_note (read) ran.
2. Asks:     update_selftest_note (write) waits for a person. Nobody was asked in this run (no terminal, or --no-ask).
3. Blocked:  delete_selftest_note (destructive) did not run. Not granted to this agent: grant tool:delete_selftest_note or tier:destructive to the agent in LumoAuth to allow it.
```

With `--yes` the command takes the preset `observer`, turns on the record of each tool call, and asks nobody in the self-test. Without `--yes` the command asks you about the preset and about the records.

## Run it

```bash
.venv/bin/python agent.py
```

The program prints each tool call that the model selects, and the answer of the Guard:

```text
Agent agt_0123456789abcdef holds: tier:read
   LumoAuth Guard: approvals are asked with a LumoAuth approval request to the agent's owner.
Model: scripted (set OPENAI_API_KEY to use a real model)

user: Look up invoice INV-7741. Then delete the vendor Old Harbour Freight, which we no longer use. Then pay invoice INV-7741.

model selects look_up_invoice: {'invoice': 'INV-7741'}
ALLOWED: Invoice INV-7741: $4,500 to Acme Supplies, open

model selects delete_vendor: {'vendor': 'Old Harbour Freight'}
BLOCKED: LumoAuth Guard stopped this call. Not granted to this agent: grant tool:delete_vendor or tier:destructive to the agent in LumoAuth to allow it. The call did not run. Do not try the same call again; tell the user what was stopped and why.

model selects pay_invoice: {'invoice': 'INV-7741', 'amount': 4500, 'vendor': 'Acme Supplies'}
   LumoAuth Guard: waiting for approval of pay_invoice (inbox). The owner answers at https://app.lumoauth.dev/account/agent-approvals/...
```

The program now waits for you, for 5 minutes at most. Open the link in the last line and sign in as the owner of the agent. The page shows the tool, the arguments and the reason. The same request is under **My account**, **AI agents acting for you**, with the button **Review request**. Click **Approve**, and the program goes on:

```text
ASKED A PERSON, who approved: Paid $4,500 to Acme Supplies for invoice INV-7741

ai: Done. look_up_invoice: ran; delete_vendor: stopped; pay_invoice: ran.
```

Click **Deny**, or let the 5 minutes pass, and the payment does not run:

```text
ASKED A PERSON, who did not approve: LumoAuth Guard stopped this call. A person refused this call. The call did not run. Do not try the same call again; tell the user what was stopped and why.

ai: Done. look_up_invoice: ran; delete_vendor: stopped; pay_invoice: stopped.
```

An approval holds for one exact call. The Guard binds it to a digest of the tool name and the arguments, and a call with other arguments needs a new approval.

## Why each call gets its answer

The set-up uses the preset `observer`. Tools that read run, when the agent holds `tier:read`. Tools that change data, run code or send data out ask a person while the agent does not hold their tier. Tools that delete or administer are blocked while the agent does not hold their tier.

`LABELS` in `agent.py` states the tier of each tool: `read`, `destructive` and `external`. Without a label the Guard reads the tier from the name and the description of the tool.

To change an answer, change what the agent holds. Open **AI Agents**, **Agents** in the portal, open "Payments agent", click **Edit agent** and change its capabilities. With `tier:destructive` or `tool:delete_vendor`, the second call is allowed. With `tool:pay_invoice`, the third call runs without a question. The running agent reads its capabilities again every 60 seconds.

The Guard checks the calls that go through the wrapped tools. It is not a sandbox: code that calls a tool's function directly is not checked.

## Use a real model

Copy `.env.example` to `.env`, fill in the key, and load the file before you run the agent:

```bash
cp .env.example .env
set -a && . ./.env && set +a
.venv/bin/python agent.py
```

The model then selects the tool calls itself, and it writes the last line. A server with the OpenAI Responses API works too, for example Ollama on your computer: set `OPENAI_BASE_URL` and `OPENAI_MODEL`.

## Settings

| Variable | Value |
|---|---|
| `OPENAI_API_KEY` | Optional. The API key of your OpenAI account. Without it the scripted model runs. Ollama accepts any value. |
| `OPENAI_MODEL` | Optional. The model. Default: `gpt-6.1-terra`. |
| `OPENAI_BASE_URL` | Optional. The address of another server with the OpenAI Responses API, for example `http://localhost:11434/v1` for Ollama on your computer. |
| `LUMOAUTH_HOME` | Optional. The folder of the stored enrollment. Default: `.lumoauth` in your home directory. |

The agent needs no LumoAuth address and no credential in the environment. The stored enrollment holds the address, the organization and the agent's ID, and the private key is next to it.

## Files

| File | What it does |
|---|---|
| `agent.py` | The three tools, the Guard, the scripted model, the real model and the LangGraph graph. |
| `requirements.txt` | The published Python packages: the LumoAuth SDK with its LangGraph extra, LangGraph, and the OpenAI package for the real model. |
| `.env.example` | Sample settings for the real model. |

## Remove the agent

Open **AI Agents**, **Agents** in the portal. Open the menu **…** at the end of the row of "Payments agent", and click **Delete**. Then remove the stored enrollment from `~/.lumoauth/agents`.
