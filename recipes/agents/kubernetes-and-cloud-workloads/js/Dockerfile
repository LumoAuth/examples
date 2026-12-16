# The image of the pod: the program of this recipe and the one package that
# it needs.
#
#   docker build -t registry.example.com/order-sync:1.0 agents/kubernetes-and-cloud-workloads/js
FROM node:22-alpine
WORKDIR /app
RUN npm install @lumoauth/agent
COPY agent.mjs .
USER node
CMD ["node", "agent.mjs"]
