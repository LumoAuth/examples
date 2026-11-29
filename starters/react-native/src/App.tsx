import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Button,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { UserInfo } from '@lumoauth/client';
import {
  API_URL,
  callApi,
  getUserInfo,
  isConfigured,
  REDIRECT_URI,
  session,
  signIn,
  signOut,
} from './auth';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function App() {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [profile, setProfile] = useState<UserInfo | null>(null);
  const [apiResponse, setApiResponse] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void session.hydrate();
  }, []);

  useEffect(() => {
    if (!status.isSignedIn) {
      setProfile(null);
      setApiResponse(null);
      return;
    }

    let cancelled = false;
    getUserInfo()
      .then((user) => {
        if (!cancelled) {
          setProfile(user);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [status.isSignedIn]);

  async function handleSignIn() {
    setBusy(true);
    setError(null);
    try {
      await signIn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCallApi() {
    setBusy(true);
    setError(null);
    try {
      const data = await callApi();
      setApiResponse(JSON.stringify(data, null, 2));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    setError(null);
    try {
      await signOut();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!status.isLoaded) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" />
        <Text style={styles.muted}>Loading session…</Text>
      </View>
    );
  }

  const activeError = error ?? status.error;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>LumoAuth React Native Starter</Text>

      {status.isSignedIn ? (
        <View style={styles.section}>
          <View style={styles.card}>
            <Text style={styles.label}>Signed in as</Text>
            {profile ? (
              <>
                {profile.name ? <Text style={styles.value}>{profile.name}</Text> : null}
                {profile.email ? <Text style={styles.value}>{profile.email}</Text> : null}
                <Text style={styles.mono}>sub: {profile.sub}</Text>
              </>
            ) : (
              <Text style={styles.muted}>Loading profile…</Text>
            )}
          </View>

          <Button
            title={busy ? 'Working…' : 'Call protected API'}
            disabled={busy}
            onPress={handleCallApi}
          />
          <Text style={styles.hint}>
            Endpoint: {API_URL || 'LumoAuth UserInfo (set EXPO_PUBLIC_API_URL for your API)'}
          </Text>

          {apiResponse ? (
            <View style={styles.card}>
              <Text style={styles.label}>API response</Text>
              <Text style={styles.mono}>{apiResponse}</Text>
            </View>
          ) : null}

          <Button title="Sign out" disabled={busy} onPress={handleSignOut} />
        </View>
      ) : (
        <View style={styles.section}>
          <Text style={styles.body}>
            Sign in through the system browser with PKCE and redirect back to {REDIRECT_URI}.
          </Text>

          {!isConfigured ? (
            <View style={styles.card}>
              <Text style={styles.label}>Setup required</Text>
              <Text style={styles.body}>
                Copy .env.example to .env and set EXPO_PUBLIC_LUMOAUTH_ORG_ID and
                EXPO_PUBLIC_LUMOAUTH_CLIENT_ID before signing in.
              </Text>
            </View>
          ) : null}

          <Button
            title={busy ? 'Signing in…' : 'Sign in with LumoAuth'}
            disabled={busy}
            onPress={handleSignIn}
          />
        </View>
      )}

      {activeError ? <Text style={styles.error}>{activeError}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
  container: {
    flexGrow: 1,
    padding: 24,
    paddingTop: 64,
    gap: 16,
  },
  title: {
    fontSize: 22,
    fontWeight: '600',
  },
  section: {
    gap: 12,
  },
  card: {
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#d4d4d8',
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    color: '#52525b',
  },
  value: {
    fontSize: 16,
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
    color: '#27272a',
  },
  hint: {
    fontSize: 13,
    color: '#52525b',
  },
  muted: {
    fontSize: 14,
    color: '#71717a',
  },
  mono: {
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 12,
    color: '#18181b',
  },
  error: {
    fontSize: 14,
    color: '#b91c1c',
  },
});
