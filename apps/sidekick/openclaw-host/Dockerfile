FROM node:24-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ARG OPENCLAW_VERSION=2026.11.5
RUN npm install -g "openclaw@${OPENCLAW_VERSION}" --no-audit --no-fund --loglevel=error

RUN useradd --create-home --shell /bin/bash sidekick
USER sidekick
WORKDIR /home/sidekick

# LumoAuth Guard. It blocks every tool call until `openclaw lumoauth setup` ends.
RUN openclaw plugins install npm:@lumoauth/openclaw --force --accept-capabilities

COPY --chown=sidekick openclaw.json .openclaw/openclaw.json
COPY --chown=sidekick workspace/ .openclaw/workspace/
COPY setup.sh /app/setup.sh

# A bare repository stands in for the server that `git push` sends to.
RUN mkdir -m 0700 .lumoauth \
  && git init -q --bare origin.git \
  && cd .openclaw/workspace \
  && git init -q -b main \
  && git config user.name "Maya Chen" \
  && git config user.email "maya.chen@northwind-labs.example.com" \
  && git remote add origin /home/sidekick/origin.git \
  && git add notes.md report.txt \
  && git commit -q -m "Add the release notes"

EXPOSE 28789

# The container is the boundary of this agent, so OpenClaw's own Docker sandbox is off.
CMD ["openclaw", "gateway"]
