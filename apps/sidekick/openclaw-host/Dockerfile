FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ARG OPENCLAW_VERSION=2026.11.5
RUN npm install -g "openclaw@${OPENCLAW_VERSION}" --no-audit --no-fund --loglevel=error

RUN useradd --create-home --shell /bin/bash sidekick

USER sidekick
WORKDIR /app

# Install the published LumoAuth Guard plugin for OpenClaw.
# Until `openclaw lumoauth setup` finishes, the Guard fails closed and blocks every tool call.
RUN openclaw plugins install npm:@lumoauth/openclaw --force --accept-capabilities

COPY --chown=sidekick:sidekick openclaw.config.json /home/sidekick/.openclaw/openclaw.json
COPY --chown=sidekick:sidekick setup.sh /app/setup.sh
COPY --chown=sidekick:sidekick tasks/ /app/tasks/
COPY --chown=sidekick:sidekick workspace/ /home/sidekick/.openclaw/workspace/

RUN chmod +x /app/setup.sh \
  && mkdir -p /home/sidekick/.lumoauth/guard/openclaw \
  && chmod 0700 /home/sidekick/.lumoauth /home/sidekick/.lumoauth/guard /home/sidekick/.lumoauth/guard/openclaw \
  && git -C /home/sidekick/.openclaw/workspace init -q \
  && git -C /home/sidekick/.openclaw/workspace config user.name "Maya Chen" \
  && git -C /home/sidekick/.openclaw/workspace config user.email "maya.chen@example.com" \
  && git -C /home/sidekick/.openclaw/workspace add notes.md report.txt \
  && git -C /home/sidekick/.openclaw/workspace commit -q -m "Initial Northwind Labs workspace"

ENV LUMOAUTH_GUARD_HOME=/home/sidekick/.lumoauth/guard/openclaw
ENV WORKSPACE_DIR=/home/sidekick/.openclaw/workspace

# Start the scripted mock model so `tasks/demo-tasks.mjs` can run without external LLM keys.
CMD ["bash", "-c", "PORT=${MOCK_LLM_PORT:-47321} TOOL_CALL_FILE=/tmp/sidekick-tool-call.json node /app/tasks/mock-llm.mjs & exec sleep infinity"]
