import { Component, OnInit, inject, signal } from '@angular/core';
import { LumoAuthService } from '../auth/lumo-auth.service';

const EDIT_PERMISSION = 'document.edit';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  template: `
    <h1>Dashboard</h1>
    @if (auth.user(); as user) {
      <dl class="profile">
        @if (user.name) {
          <dt>Name</dt>
          <dd>{{ user.name }}</dd>
        }
        @if (user.email) {
          <dt>Email</dt>
          <dd>{{ user.email }}</dd>
        }
        <dt>Subject</dt>
        <dd><code>{{ user.sub }}</code></dd>
      </dl>
    }

    <section class="actions">
      @if (checkingPermission()) {
        <p>Checking permission <code>{{ permission }}</code>…</p>
      } @else if (canEdit()) {
        <button type="button" (click)="onEdit()">Edit document</button>
        @if (status()) {
          <p>{{ status() }}</p>
        }
      } @else {
        <p>You do not have the <code>{{ permission }}</code> permission.</p>
      }
    </section>
  `,
})
export class DashboardComponent implements OnInit {
  readonly auth = inject(LumoAuthService);
  readonly permission = EDIT_PERMISSION;
  readonly checkingPermission = signal(true);
  readonly canEdit = signal(false);
  readonly status = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      this.canEdit.set(await this.auth.hasPermission(this.permission));
    } catch {
      this.canEdit.set(false);
    } finally {
      this.checkingPermission.set(false);
    }
  }

  onEdit(): void {
    this.status.set('Edit action allowed by LumoAuth.');
  }
}
