# The image of the MCP server container in sidecar.yaml: the server of this
# recipe and the packages that it needs.
#
#   docker build -t registry.example.com/invoices-mcp:1.0.0 mcp-servers/envoy-and-kubernetes/js
FROM node:22-alpine
WORKDIR /app
RUN npm install express@5 @modelcontextprotocol/sdk@1 zod
COPY upstream.mjs .
USER node
CMD ["node", "upstream.mjs"]
