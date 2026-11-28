// The start page: a sign-in button, or the profile of the signed-in person.
import { Component, OnInit, signal } from '@angular/core';
import type { UserInfo } from '@lumoauth/client';
import { auth, callbackPath, finishSignIn, session, signIn, signOut } from './auth';

@Component({
  selector: 'app-root',
  template: `
    <main>
      <h1>Sign in through the hosted page</h1>
      @if (error()) {
        <p role="alert">Sign-in did not finish: {{ error() }}</p>
      }
      @if (status() === 'unauthenticated') {
        <p>Nobody is signed in.</p>
        <button type="button" (click)="signIn()">Sign in</button>
      }
      @if (user(); as person) {
        <p>Signed in as {{ person.email }}</p>
        <p>Name: {{ person.name }}</p>
        <button type="button" (click)="callApi()">Call the API</button>
        <p>{{ answer() }}</p>
        <button type="button" (click)="signOut()">Sign out</button>
      }
    </main>
  `,
})
export class App implements OnInit {
  protected readonly status = signal('loading');
  protected readonly user = signal<UserInfo | null>(null);
  protected readonly answer = signal('');
  protected readonly error = signal('');
  protected readonly signIn = signIn;
  protected readonly signOut = signOut;

  async ngOnInit(): Promise<void> {
    try {
      if (window.location.pathname === callbackPath) {
        await finishSignIn();
        window.history.replaceState({}, '', '/');
      }
      // Reads the tokens that an earlier page load stored.
      await session.hydrate();
      if (session.getSnapshot().isSignedIn) {
        this.user.set(await auth.getUserInfo((await session.getToken())!));
      }
    } catch (reason) {
      this.error.set((reason as Error).message);
    }
    this.status.set(session.getSnapshot().status);
  }

  // getToken() returns the access token and renews it first when it is about
  // to expire. Send it to your own API in the same way.
  protected async callApi(): Promise<void> {
    const token = (await session.getToken())!;
    const info = await auth.getUserInfo(token);
    this.answer.set(`UserInfo with the access token: sub ${info.sub}`);
  }
}
