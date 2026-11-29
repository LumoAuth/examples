# LangGraph agent with approval

A LangGraph agent whose risky tool runs only after a person approves the action on their phone.

```text
START -> plan --tool call--> ask_human --approved--> send_wire -> plan -> END
          |                            \-otherwise-> cancel ----> plan -> END
          \-no tool call-> END
```

The push prompt shows the exact arguments that the model selected, and `send_wire` runs that same tool call only after approval.

## What you get

- A LangGraph graph with a `plan` node, an `ask_human` node, a `send_wire` tool node, and a `cancel` node.
- An agent that signs in to LumoAuth with client credentials and sends a push prompt before `wire_transfer` runs.
- Handling for denials, timeouts, and an approver who has no enrolled device (`LumoAuthApprovalNotDeliveredError`), so `cancel` returns the status to the model.

## Create it

Before you run the agent, prepare two items in your LumoAuth organization:

- An agent with **May act on behalf of users** turned on.
- A user in the same organization who has the LumoAuth app enrolled on their phone.

Install the Python dependencies, copy `.env.example` to `.env`, load the file, and run `wire_agent.py`:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
# Fill in .env with your organization, agent credentials, approver email, and OpenAI key.
set -a && . ./.env && set +a
.venv/bin/python wire_agent.py
```

Approve the prompt on the phone, and the graph runs `send_wire`. Deny it, let 90 seconds pass, or ask a user who has no enrolled phone, and the graph runs `cancel`.

## Settings

| Variable | Value |
|---|---|
| `LUMOAUTH_URL` | The address of LumoAuth: `https://app.lumoauth.dev`, or `https://eu.app.lumoauth.dev` for the EU region. |
| `LUMOAUTH_ORG_ID` | Your organization, for example `acme-corp`. |
| `AGENT_CLIENT_ID` | The client ID of your agent. |
| `AGENT_CLIENT_SECRET` | The client secret of your agent. |
| `APPROVER_EMAIL` | The email address of the person who approves on their phone. They need the LumoAuth app enrolled. Default: `treasurer@northwind-labs.example`. |
| `OPENAI_API_KEY` | The API key of your OpenAI account, for the model. |
| `OPENAI_MODEL` | Optional. The model. Default: `gpt-4o-mini`. |

## Files

| File | What it does |
|---|---|
| `wire_agent.py` | The LangGraph graph that authenticates the agent, requests push approval on the approver's phone, and runs `wire_transfer` only after an approval. |
| `requirements.txt` | The published Python packages for LangGraph, OpenAI, and the LumoAuth SDK. |
| `.env.example` | Sample environment settings for LumoAuth, the approver, and OpenAI. |
