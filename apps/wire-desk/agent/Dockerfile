FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY trace.py wire_agent.py ./

ENTRYPOINT ["python", "wire_agent.py"]
