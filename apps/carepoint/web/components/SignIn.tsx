import { LogIn } from 'lucide-react';
import { AppHeader } from './AppHeader';

export function SignIn({ region }: { region: 'EU' | 'US' }) {
  return (
    <div className="cp-shell">
      <AppHeader title="Carepoint Clinical Portal" region={region} current="/" signedIn={false} />
      <section className="cp-card" style={{ maxWidth: 740, margin: '28px auto' }}>
        <h2>Sign in to Northwind General Hospital</h2>
        <p className="cp-muted">
          LumoAuth decides about every patient record with your care team, your shift, and the
          network that you use. In an emergency, an eligible clinician can override a refusal for
          one hour, after a fresh second factor.
        </p>
        <a href="/api/auth/login" className="cp-btn cp-btn-primary" style={{ marginTop: 12 }}>
          <LogIn size={15} aria-hidden="true" />
          Sign in with LumoAuth
        </a>
      </section>
    </div>
  );
}
