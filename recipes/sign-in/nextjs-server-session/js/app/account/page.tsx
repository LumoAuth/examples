// Protected in the page itself. protectPage() redirects a signed-out visitor
// to sign-in and brings the person back here afterwards.
import { protectPage } from '@lumoauth/nextjs/server';

export default async function Account() {
  const { userId } = await protectPage({ returnTo: '/account' });
  return (
    <main>
      <h1>Account</h1>
      <p>User ID: {userId}</p>
      <a href="/">Home</a>
    </main>
  );
}
