# The image of the Job: the lumo CLI, kubectl and jq.
FROM alpine:3.22
RUN apk add --no-cache curl jq kubectl
# The install script checks the download against its published checksum.
RUN curl -fsSL https://raw.githubusercontent.com/LumoAuth/cli/main/install.sh | sh \
  && mv /root/.local/bin/lumo /usr/local/bin/lumo
COPY cli/register.sh /usr/local/bin/register.sh
USER 65532
CMD ["sh", "/usr/local/bin/register.sh"]
