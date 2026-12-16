FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY tracer.py deploy_agent.py ./
EXPOSE 8081
USER nobody
CMD ["python", "deploy_agent.py", "--serve"]
