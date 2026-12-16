FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY server.py ./

USER nobody

ENV HOST=0.0.0.0
ENV PORT=3001
ENV MCP_PATH=/warehouse/mcp

EXPOSE 3001

CMD ["python", "server.py"]
