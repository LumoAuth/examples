import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessTokenGuard } from './access-token.guard.js';
import { LumoAuthService } from './lumoauth.service.js';
import { PermissionGuard } from './permission.guard.js';

// Both guards run for every route of the app, in this order. A route without a
// decorator needs a valid access token.
@Module({
  providers: [
    LumoAuthService,
    { provide: APP_GUARD, useClass: AccessTokenGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
  ],
})
export class AuthModule {}
