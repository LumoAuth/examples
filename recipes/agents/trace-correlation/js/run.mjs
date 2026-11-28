// One run of an agent, traced with OpenTelemetry. Each call to LumoAuth
// carries the traceparent header of the run, and LumoAuth stores the trace ID
// with the audit rows that the calls write.
//
//   node agents/trace-correlation/js/run.mjs
import { trace } from '@opentelemetry/api';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { LumoAgent } from '@lumoauth/agent';

// Tracing for this process. The instrumentation adds the traceparent header
// to every fetch, also to the requests of the LumoAuth SDK. To see the spans
// in Langfuse, LangSmith, Arize or your own collector, add an exporter here.
const provider = new NodeTracerProvider();
provider.register();
new UndiciInstrumentation();

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
const agent = new LumoAgent();
const tracer = trace.getTracer('trip-planner');

// One run of the agent is one trace. Every span of the run shares its ID.
await tracer.startActiveSpan('plan-trip', async (run) => {
  console.log(`trace ID: ${run.spanContext().traceId}`);
  for (const action of ['trips:read', 'trips:book']) {
    const answer = await agent.ask(action, { trip: 'TRIP-2207' });
    console.log(`${action}: ${answer.allowed ? 'allowed' : 'denied'}`);
  }
  run.end();
});
await provider.shutdown();
