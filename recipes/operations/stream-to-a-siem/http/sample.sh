#!/bin/sh
# Post one log record to the collector, in the form that LumoAuth sends.
# Use it to check the collector before you add the sink.
#
#   sh operations/stream-to-a-siem/http/sample.sh
set -eu

COLLECTOR_URL="${COLLECTOR_URL:-http://localhost:4318}"

# One audit event is one log record. The body is the message of the event,
# and the fields of the event are attributes.
curl --silent --show-error --fail "$COLLECTOR_URL/v1/logs" \
  --header "Content-Type: application/json" \
  --data '{
    "resourceLogs": [{
      "resource": {"attributes": [
        {"key": "service.name", "value": {"stringValue": "lumoauth"}},
        {"key": "service.namespace", "value": {"stringValue": "lumoauth"}}
      ]},
      "scopeLogs": [{
        "scope": {"name": "lumoauth.audit", "version": "2.0"},
        "logRecords": [{
          "timeUnixNano": "1795770000000000000",
          "severityNumber": 13,
          "severityText": "WARN",
          "body": {"stringValue": "Failed password login for maya.chen@example.com"},
          "attributes": [
            {"key": "lumoauth.tenant.slug", "value": {"stringValue": "acme-corp"}},
            {"key": "event.name", "value": {"stringValue": "login.failed"}},
            {"key": "event.action", "value": {"stringValue": "login"}},
            {"key": "event.outcome", "value": {"stringValue": "failure"}},
            {"key": "enduser.name", "value": {"stringValue": "maya.chen@example.com"}},
            {"key": "client.address", "value": {"stringValue": "203.0.113.0/24"}},
            {"key": "lumoauth.request_id", "value": {"stringValue": "2d92dd89-1b75-4e30-83ee-bb8fc05f574c"}}
          ]
        }]
      }]
    }]
  }'
echo
echo "sent: look for login.failed in the output of the collector"
