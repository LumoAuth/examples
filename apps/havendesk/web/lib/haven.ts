/**
 * Calls Haven's runner (agent/server.py). Only the server of the dashboard does
 * this. The access token of the person goes along and never reaches the browser.
 */
import 'server-only';

import { NextResponse } from 'next/server';

function havenUrl(): string {
  return (process.env.HAVEN_AGENT_URL || 'http://localhost:8003').replace(/\/+$/, '');
}

export async function callHaven(path: string, body: Record<string, unknown>): Promise<NextResponse> {
  try {
    const response = await fetch(`${havenUrl()}${path}`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await response.json()) as Record<string, unknown>;
    return NextResponse.json(data, { status: response.status });
  } catch {
    return NextResponse.json(
      { error: 'Haven does not answer. Check that the agent service runs.' },
      { status: 502 },
    );
  }
}
