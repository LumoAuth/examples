import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LumoAuthService } from '../auth/lumo-auth.service';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [RouterLink],
  template: `
    @if (!auth.isLoaded()) {
      <p>Loading session…</p>
    } @else if (auth.isSignedIn()) {
      <h1>Signed in</h1>
      <p>
        Signed in as
        <strong>{{ auth.user()?.name ?? auth.user()?.email ?? auth.user()?.sub }}</strong>.
      </p>
      <div class="actions">
        <a routerLink="/dashboard">Open dashboard</a>
        <button type="button" (click)="auth.signOut()">Sign out</button>
      </div>
    } @else {
      <h1>LumoAuth Angular starter</h1>
      <p>Sign in through the LumoAuth hosted page to open the protected dashboard.</p>
      <button type="button" (click)="auth.signIn()">Sign in</button>
    }
  `,
})
export class HomeComponent {
  readonly auth = inject(LumoAuthService);
}
