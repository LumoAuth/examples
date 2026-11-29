import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { LumoAuthService } from './lumo-auth.service';

export const authGuard: CanActivateFn = async () => {
  const auth = inject(LumoAuthService);
  const router = inject(Router);

  await auth.ready;
  if (auth.isSignedIn()) {
    return true;
  }
  return router.createUrlTree(['/']);
};
