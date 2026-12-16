import { Injectable } from '@nestjs/common';
import { createAccessTokenVerifier } from '@lumoauth/agent';
import { LumoAuthAddress, LumoAuthBackend, LumoAuthNotFoundError } from '@lumoauth/backend';

const setting = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing. Copy .env.example to .env and fill it in.`);
  return value;
};

@Injectable()
export class LumoAuthService {
  private readonly baseUrl = process.env.LUMOAUTH_URL || 'https://app.lumoauth.dev';
  private readonly orgId = setting('LUMOAUTH_ORG_ID');
  private readonly audience = setting('API_AUDIENCE');

  // Checks the signature with the key set of the organization, and the issuer,
  // the audience and the expiry. It keeps the key set in memory.
  private readonly verifier = createAccessTokenVerifier({
    issuer: new LumoAuthAddress({ baseUrl: this.baseUrl, orgId: this.orgId }).issuer,
    resource: this.audience,
  });

  // The API key asks LumoAuth about the person that the token names. Without
  // the cache, a change of roles applies to the next request.
  private readonly lumo = new LumoAuthBackend({
    baseUrl: this.baseUrl,
    orgId: this.orgId,
    secretKey: setting('LUMOAUTH_API_KEY'),
    cache: false,
  });

  /** Returns the claims of the request's access token, or throws `AccessTokenError`. */
  verifyRequest(request: { method: string; path: string; headers: Record<string, string | string[] | undefined> }) {
    return this.verifier.verifyRequest({
      method: request.method,
      // The public address, which a DPoP proof names.
      url: new URL(request.path, this.audience).href,
      headers: request.headers,
    });
  }

  async hasPermission(userId: string, permission: string): Promise<boolean> {
    try {
      return await this.lumo.permissions.check(permission, undefined, { userId });
    } catch (error) {
      // The token names no person of the organization, for example an application.
      if (error instanceof LumoAuthNotFoundError) return false;
      throw error;
    }
  }
}
