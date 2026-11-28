// The screen of the app: a sign-in button, or the signed-in person.
//
//   cd sign-in/react-native/js && npm install && npx expo run:android
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Button, Text, View } from 'react-native';
import { auth, session, signIn, signOut } from './auth';

export default function App() {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [email, setEmail] = useState('');
  const [answer, setAnswer] = useState('');

  // Load the tokens of an earlier start from the secure storage.
  useEffect(() => {
    void session.hydrate();
  }, []);

  // getToken() returns a valid access token. It renews it first when it is
  // about to expire. Send it to your own API in the same way.
  async function callApi() {
    const token = await session.getToken();
    if (!token) return;
    const user = await auth.getUserInfo(token);
    setEmail(user.email ?? '');
    setAnswer(`UserInfo answered for ${user.email}`);
  }

  useEffect(() => {
    if (status.isSignedIn) void callApi();
  }, [status.isSignedIn]);

  if (!status.isLoaded) return <Text>Loading…</Text>;
  return (
    <View style={{ padding: 24, paddingTop: 64, gap: 12 }}>
      {status.isSignedIn ? (
        <>
          <Text>Signed in as {email}</Text>
          <Button title="Call the API" onPress={callApi} />
          <Text>{answer}</Text>
          <Button title="Sign out" onPress={signOut} />
        </>
      ) : (
        <>
          <Text>Nobody is signed in.</Text>
          <Button title="Sign in" onPress={signIn} />
        </>
      )}
    </View>
  );
}
