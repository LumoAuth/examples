FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/remediation-service .

FROM alpine:3.22
RUN apk add --no-cache ca-certificates
COPY --from=build /out/remediation-service /usr/local/bin/remediation-service
EXPOSE 8080
USER nobody
ENTRYPOINT ["/usr/local/bin/remediation-service"]
