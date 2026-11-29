import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { LumoAuthService } from '../auth/lumo-auth.service';

@Component({
  selector: 'app-callback',
  standalone: true,
  imports: [RouterLink],
  template: `
    @if (error()) {
      <h1>Sign-in failed</h1>
      <p>{{ error() }}</p>
      <a routerLink="/">Back to home</a>
    } @else {
      <p>Completing sign-in…</p>
    }
  `,
})
export class CallbackComponent implements OnInit {
  private readonly auth = inject(LumoAuthService);
  private readonly router = inject(Router);
  readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      await this.auth.handleCallback();
      await this.router.navigate(['/dashboard'], { replaceUrl: true });
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    }
  }
}
