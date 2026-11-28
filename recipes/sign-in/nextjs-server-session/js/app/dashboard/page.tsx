// Protected in proxy.ts: a signed-out visitor never reaches this component.
import { auth } from '@lumoauth/nextjs/server';

export default async function Dashboard() {
  const { userId, getToken } = await auth();
  return (
    <main>
      <h1>Dashboard</h1>
      <p>User ID: {userId}</p>
      <p>The server holds an access token: {getToken() ? 'yes' : 'no'}</p>
      <a href="/">Home</a>
    </main>
  );
}
