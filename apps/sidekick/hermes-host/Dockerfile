FROM nousresearch/hermes-agent:v1.0.4

# The image has its own supervisor for servers. This container only waits for
# `docker compose exec`, so it starts without it.
ENTRYPOINT []
USER root
RUN useradd --create-home --shell /bin/bash sidekick
USER sidekick
WORKDIR /home/sidekick/workspace

ENV HOME=/home/sidekick \
    HERMES_HOME=/home/sidekick/.hermes \
    HERMES_WRITE_SAFE_ROOT=/home/sidekick/workspace

COPY --chown=sidekick config.yaml /home/sidekick/.hermes/config.yaml
COPY --chown=sidekick workspace/ /home/sidekick/workspace/
COPY setup.sh /app/setup.sh

# LumoAuth Guard. It blocks every tool call until `hermes lumoauth setup` ends.
RUN hermes plugins install lumoauth/hermes --enable --yes-deps --force

# A bare repository stands in for the server that `git push` sends to.
RUN mkdir -m 0700 ../.lumoauth \
  && git init -q --bare ../origin.git \
  && git init -q -b main \
  && git config user.name "Maya Chen" \
  && git config user.email "maya.chen@northwind-labs.example.com" \
  && git remote add origin /home/sidekick/origin.git \
  && git add notes.md report.txt \
  && git commit -q -m "Add the release notes"

CMD ["sleep", "infinity"]
