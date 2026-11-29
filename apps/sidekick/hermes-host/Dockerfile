FROM python:3.12-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Install the published LumoAuth Guard plugin for Hermes Agent (exposes `lumoauth-hermes`).
RUN pip install --no-cache-dir "lumoauth-hermes>=0.1.3"

RUN useradd --create-home --shell /bin/bash sidekick

USER sidekick
WORKDIR /app

COPY --chown=sidekick:sidekick config.yaml /home/sidekick/.hermes/config.yaml
COPY --chown=sidekick:sidekick setup.sh /app/setup.sh
COPY --chown=sidekick:sidekick tasks/ /app/tasks/
COPY --chown=sidekick:sidekick workspace/ /home/sidekick/workspace/

RUN chmod +x /app/setup.sh \
  && mkdir -p /home/sidekick/.lumoauth/guard/hermes \
  && chmod 0700 /home/sidekick/.lumoauth /home/sidekick/.lumoauth/guard /home/sidekick/.lumoauth/guard/hermes \
  && git -C /home/sidekick/workspace init -q \
  && git -C /home/sidekick/workspace config user.name "Maya Chen" \
  && git -C /home/sidekick/workspace config user.email "maya.chen@example.com" \
  && git -C /home/sidekick/workspace add notes.md report.txt \
  && git -C /home/sidekick/workspace commit -q -m "Initial Northwind Labs workspace"

ENV HERMES_HOME=/home/sidekick/.hermes
ENV LUMOAUTH_GUARD_HOME=/home/sidekick/.lumoauth/guard/hermes
ENV WORKSPACE_DIR=/home/sidekick/workspace
ENV PYTHONDONTWRITEBYTECODE=1

CMD ["sleep", "infinity"]
