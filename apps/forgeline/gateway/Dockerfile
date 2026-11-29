FROM golang:1.23-alpine AS builder
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY main.go ./
RUN CGO_ENABLED=0 go build -o /out/gateway .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates wget
COPY --from=builder /out/gateway /usr/local/bin/gateway
EXPOSE 4100
ENTRYPOINT ["/usr/local/bin/gateway"]
