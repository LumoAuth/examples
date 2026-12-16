# LangGraph agent with approval

A LangGraph agent whose risky tool runs only after a person approves the action in LumoAuth.

```text
START -> plan --tool call--> ask_human --approved--> send_wire -> plan -> END
          |                            \-otherwise-> cancel ----> plan -> END
          \-no tool call-> END
```

The person sees the exact arguments that the model selected, and `send_wire` runs that same tool call only after approval.

## What you get

- A LangGraph graph with a `plan` node, an `ask_human` node, a `send_wire` node, and a `cancel` node.
- An agent that signs in to LumoAuth with client credentials and asks for a just-in-time permission before `wire_transfer` runs.
- A token for the approved wire. It names the invoice, the amount and the vendor, it is valid for 5 minutes, and the end of the task revokes it.
- A `cancel` node for a denial and for a request that nobody answers. It returns the status to the model.

## Create it

You need Python 3.11 or later, and two values:

- An API key of your LumoAuth organization with the scopes `admin:agents:read`, `admin:agents:write` and `admin:users:write`. `setup_agent.py` uses it once.
- An OpenAI API key for the model. A server with the OpenAI Responses API works too, for example Ollama on your computer: set `OPENAI_BASE_URL` and `OPENAI_MODEL`.

Install the Python dependencies and copy `.env.example` to `.env`. Fill in your organization and the two keys. Then register the agent:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
set -a && . ./.env && set +a
.venv/bin/python setup_agent.py
```

The script registers "Payments agent" and prints its client ID and secret. Put both in `.env` and remove the API key. The owner of an agent cannot approve its requests, so the script gives the agent to a sample user, Maya Chen. You can then approve as administrator.

Load the file again and run the agent:

```bash
set -a && . ./.env && set +a
.venv/bin/python wire_agent.py
```

## Approve the wire

The program stops at `waiting for a person`. Open **AI Agents**, **Approvals** in the portal. The request "Wire $4,500 to Acme Supplies for invoice INV-7741" is pending. Open the menu **…** at the end of the row, and click **Approve**. The graph then runs `send_wire`:

```text
[plan]
model selects wire_transfer: {'vendor': 'Acme Supplies', 'amount': 4500, 'invoice': 'INV-7741'}
   waiting for a person (5 minutes at most): $4,500 to Acme Supplies for invoice INV-7741

[ask_human]
approval status: approved
   wire sent: $4,500 to Acme Supplies for invoice INV-7741

[send_wire]
tool: Wired $4,500 to Acme Supplies for invoice INV-7741

[plan]
ai: The wire transfer of $4,500 to Acme Supplies for invoice INV-7741 has been completed successfully.
```

The last line is an example, because the model writes it. Click **Deny**, or let 5 minutes pass, and the graph runs `cancel`: no wire is sent.

LumoAuth also sends the request by email to each person who may approve. A person who uses the LumoAuth app gets it on the phone.

## Settings

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `LUMOAUTH_API_KEY` | For `setup_agent.py` only: an API key with the scopes `admin:agents:read`, `admin:agents:write` and `admin:users:write`. Remove it after the setup. |
| `AGENT_CLIENT_ID` | The client ID of the agent. `setup_agent.py` prints it. |
| `AGENT_CLIENT_SECRET` | The client secret of the agent. `setup_agent.py` prints it. |
| `OPENAI_API_KEY` | The API key of your OpenAI account, for the model. Ollama accepts any value. |
| `OPENAI_MODEL` | Optional. The model. Default: `gpt-6.1-terra`. |
| `OPENAI_BASE_URL` | Optional. The address of another server with the OpenAI Responses API, for example `http://localhost:11434/v1` for Ollama on your computer. |

## Files

| File | What it does |
|---|---|
| `wire_agent.py` | The LangGraph graph. It signs the agent in, asks for the permission, and runs `wire_transfer` only after an approval. |
| `setup_agent.py` | Registers the agent with the Admin API and prints its credentials. A second run makes a new secret. |
| `requirements.txt` | The published Python packages for LangGraph, OpenAI, and the LumoAuth SDK. |
| `.env.example` | Sample settings for LumoAuth and the model. |
