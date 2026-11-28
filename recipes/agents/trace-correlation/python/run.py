"""One run of an agent, traced with OpenTelemetry. Each call to LumoAuth
carries the traceparent header of the run, and LumoAuth stores the trace ID
with the audit rows that the calls write.

    python agents/trace-correlation/python/run.py
"""
from opentelemetry import trace
from opentelemetry.instrumentation.requests import RequestsInstrumentor
from opentelemetry.sdk.trace import TracerProvider

from lumoauth import LumoAuthAgent

# Tracing for this process. The instrumentation adds the traceparent header
# to every request of the requests library, also to those of the LumoAuth SDK.
# To see the spans in Langfuse, LangSmith, Arize or your own collector, add an
# exporter here.
trace.set_tracer_provider(TracerProvider())
RequestsInstrumentor().instrument()

# Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
agent = LumoAuthAgent()
tracer = trace.get_tracer("trip-planner")

# One run of the agent is one trace. Every span of the run shares its ID.
with tracer.start_as_current_span("plan-trip") as run:
    print(f"trace ID: {run.get_span_context().trace_id:032x}")
    for action in ("trips:read", "trips:book"):
        answer = agent.ask(action, {"trip": "TRIP-2207"})
        print(f"{action}: {'allowed' if answer['allowed'] else 'denied'}")

trace.get_tracer_provider().shutdown()
