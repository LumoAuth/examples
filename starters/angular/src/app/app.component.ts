import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { LumoAuthService } from './auth/lumo-auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterLink, RouterOutlet],
  template: `
    <div class="shell">
      <header class="topbar">
        <a routerLink="/" class="brand">LumoAuth Angular</a>
        <nav class="nav">
          @if (auth.isSignedIn()) {
            <a routerLink="/dashboard">Dashboard</a>
            <button type="button" (click)="auth.signOut()">Sign out</button>
          } @else if (auth.isLoaded()) {
            <button type="button" (click)="auth.signIn()">Sign in</button>
          }
        </nav>
      </header>
      <main>
        <router-outlet />
      </main>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
        font-family: system-ui, -apple-system, sans-serif;
        color: #111827;
        line-height: 1.5;
      }
      .shell {
        max-width: 42rem;
        margin: 0 auto;
        padding: 1.5rem;
      }
      .topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 1rem;
        margin-bottom: 2rem;
        border-bottom: 1px solid #e5e7eb;
      }
      .brand {
        font-weight: 600;
        color: inherit;
        text-decoration: none;
      }
      .nav {
        display: flex;
        align-items: center;
        gap: 1rem;
      }
    `,
  ],
})
export class AppComponent {
  readonly auth = inject(LumoAuthService);
}
