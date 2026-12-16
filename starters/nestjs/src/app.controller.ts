import { Controller, Get, Param, Put, Req } from '@nestjs/common';
import { Public, type AuthenticatedRequest } from './auth/access-token.guard.js';
import { RequirePermission } from './auth/permission.guard.js';

@Controller()
export class AppController {
  // For everybody.
  @Public()
  @Get()
  hello() {
    return { message: 'Hello, everybody.' };
  }

  // For a valid access token: the default for every route.
  @Get('me')
  me(@Req() request: AuthenticatedRequest) {
    return { sub: request.claims.sub };
  }

  // For a person who holds the permission.
  @RequirePermission('documents.edit')
  @Put('documents/:id')
  save(@Param('id') id: string) {
    return { document: id, saved: true };
  }
}
