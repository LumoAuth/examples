FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /out/payments-api .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates wget
COPY --from=build /out/payments-api /usr/local/bin/payments-api
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/payments-api"]
