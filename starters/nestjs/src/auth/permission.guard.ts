import { ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedRequest } from './access-token.guard.js';
import { LumoAuthService } from './lumoauth.service.js';

const PERMISSION = 'lumoauth:permission';

/** Opens a route only for people who hold the permission. */
export const RequirePermission = (permission: string) => SetMetadata(PERMISSION, permission);

/** 403 when the person that the token names does not hold the permission of the route. */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly lumoauth: LumoAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permission = this.reflector.getAllAndOverride<string | undefined>(PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!permission) return true;

    const { claims } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (claims && (await this.lumoauth.hasPermission(claims.sub, permission))) return true;
    throw new ForbiddenException(`You need the permission ${permission}.`);
  }
}
