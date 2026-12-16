'use client';

import * as React from 'react';
import { Laptop, LogOut, ShieldCheck, Smartphone } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface SessionData {
  id: string;
  /** The browser and the system: "Chrome on macOS". */
  device: string;
  ipAddress?: string | null;
  createdAt?: string | null;
  lastActivityAt?: string | null;
  /** True for the session that the person uses now, when you know it. */
  current?: boolean;
}

export interface TrustedDeviceData {
  id: string;
  label: string;
  ipAddress?: string | null;
  /** Until then, this browser does not ask for the second step. */
  expiresAt?: string | null;
  lastUsedAt?: string | null;
}

/** A short name for a browser, from its user agent. */
export function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : null;
  const system = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'macOS'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux/.test(ua) ? 'Linux' : null;
  return browser && system ? `${browser} on ${system}` : (browser ?? system ?? 'Unknown device');
}

/** Maps a row of `GET /admin/users/{userId}/sessions`. */
export function fromUserSession(row: Record<string, any>): SessionData {
  return {
    id: String(row.id),
    device: deviceName(row.userAgent),
    ipAddress: row.ipAddress ?? null,
    createdAt: row.createdAt ?? null,
    lastActivityAt: row.lastActivityAt ?? null,
  };
}

/** Maps a row of `GET /me/trusted-devices`. */
export function fromTrustedDevice(row: Record<string, any>): TrustedDeviceData {
  return {
    id: String(row.id),
    label: row.label ?? 'Unknown browser',
    ipAddress: row.ip_address ?? null,
    expiresAt: row.expires_at ?? null,
    lastUsedAt: row.last_used_at ?? null,
  };
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

export interface ActiveSessionsProps {
  sessions: SessionData[];
  trustedDevices?: TrustedDeviceData[];
  /** End one session. Throw an Error when it fails: its message appears on the row. */
  onEnd?: (id: string) => void | Promise<void>;
  /** End every session, this one included. */
  onEndAll?: () => void | Promise<void>;
  /** Ask for the second step again on this browser. */
  onForget?: (id: string) => void | Promise<void>;
  className?: string;
}

export function ActiveSessions({ sessions, trustedDevices, onEnd, onEndAll, onForget, className }: ActiveSessionsProps) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<{ key: string; text: string } | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  // After a confirmation closes, focus goes back to the button that opened it.
  const [refocus, setRefocus] = React.useState(false);
  const sessionsId = React.useId();

  const run = async (key: string, work: () => void | Promise<void>) => {
    setBusy(key);
    setProblem(null);
    try {
      await work();
      setConfirming(false);
    } catch (error) {
      setProblem({ key, text: error instanceof Error && error.message ? error.message : 'The change was not saved. Try again.' });
    } finally {
      setBusy(null);
    }
  };
  const alert = (key: string) =>
    problem?.key === key && <p role="alert" className="basis-full text-red-700 dark:text-red-400">{problem.text}</p>;

  return (
    <div className={cn('grid w-full grid-cols-1 max-w-xl gap-6 text-sm', className)}>
      <section aria-labelledby={sessionsId} className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={sessionsId} className="font-medium">Where you are signed in</h3>
          {onEndAll && sessions.length > 0 && !confirming && (
            <Button size="sm" variant="outline" autoFocus={refocus} onClick={() => setConfirming(true)}>Sign out everywhere</Button>
          )}
        </div>
        {confirming && onEndAll && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/50 p-3" role="group" aria-label="Sign out everywhere">
            <p className="min-w-0 flex-1 basis-52">This ends every session, also the one in this browser. You then sign in again.</p>
            <Button size="sm" variant="ghost" autoFocus onClick={() => { setRefocus(true); setConfirming(false); }}>Cancel</Button>
            <Button size="sm" variant="destructive" disabled={busy === 'all'} onClick={() => run('all', onEndAll)}>Sign out everywhere</Button>
            {alert('all')}
          </div>
        )}
        {sessions.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-muted-foreground">No active sessions.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {sessions.map((s) => {
              const Icon = /iPhone|iPad|Android/.test(s.device) ? Smartphone : Laptop;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-3 p-3">
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {s.device}
                      {s.current && <Badge variant="secondary">This browser</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                      {[s.ipAddress, s.lastActivityAt && `Active ${when(s.lastActivityAt)}`].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  {onEnd && (
                    <Button size="sm" variant="ghost" disabled={busy === `s${s.id}`} onClick={() => run(`s${s.id}`, () => onEnd(s.id))}>
                      <LogOut aria-hidden="true" />
                      Sign out<span className="sr-only"> {s.device}</span>
                    </Button>
                  )}
                  {alert(`s${s.id}`)}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {trustedDevices && trustedDevices.length > 0 && (
        <section aria-labelledby={`${sessionsId}-trusted`} className="grid gap-3">
          <div>
            <h3 id={`${sessionsId}-trusted`} className="font-medium">Trusted browsers</h3>
            <p className="text-muted-foreground">These browsers do not ask for the second step.</p>
          </div>
          <ul className="divide-y rounded-lg border">
            {trustedDevices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 p-3">
                <ShieldCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <p className="font-medium">{d.label}</p>
                  <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                    {[d.ipAddress, d.expiresAt && `Trusted until ${day(d.expiresAt)}`].filter(Boolean).join(' · ')}
                  </p>
                </div>
                {onForget && (
                  <Button size="sm" variant="ghost" disabled={busy === `d${d.id}`} onClick={() => run(`d${d.id}`, () => onForget(d.id))}>
                    Forget<span className="sr-only"> {d.label}</span>
                  </Button>
                )}
                {alert(`d${d.id}`)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
