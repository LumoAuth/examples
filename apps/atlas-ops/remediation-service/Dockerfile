FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/remediation-service .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates wget
COPY --from=build /out/remediation-service /usr/local/bin/remediation-service
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/remediation-service"]
