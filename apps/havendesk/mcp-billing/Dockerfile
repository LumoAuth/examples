FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY data.py signature.py server.py ./

EXPOSE 8002
CMD ["python3", "server.py"]
