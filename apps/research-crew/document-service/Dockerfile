FROM golang:1.23-alpine AS builder
WORKDIR /app

COPY go.mod go.sum* ./
RUN go mod download

COPY *.go ./
RUN CGO_ENABLED=0 GOOS=linux go build -o /document-service .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates wget
COPY --from=builder /document-service /usr/local/bin/document-service

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/document-service"]
