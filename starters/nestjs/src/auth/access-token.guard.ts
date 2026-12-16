import { Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccessTokenError, type AccessTokenClaims } from '@lumoauth/agent';
import type { Request, Response } from 'express';
import { LumoAuthService } from './lumoauth.service.js';

export type AuthenticatedRequest = Request & { claims: AccessTokenClaims };

const PUBLIC = 'lumoauth:public';

/** Opens a route for requests without an access token. */
export const Public = () => SetMetadata(PUBLIC, true);

/** 401 without a valid access token. Otherwise `request.claims` holds its claims. */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly lumoauth: LumoAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [context.getHandler(), context.getClass()])) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    if (!request.headers.authorization) {
      response.setHeader('WWW-Authenticate', 'Bearer');
      throw new UnauthorizedException();
    }
    try {
      request.claims = await this.lumoauth.verifyRequest(request);
      return true;
    } catch (error) {
      // 503: the key set could not be read. That is an error of the server, not of the token.
      if (!(error instanceof AccessTokenError) || error.statusCode === 503) throw error;
      response.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      throw new UnauthorizedException();
    }
  }
}
