# Ready-to-paste prompts for LumoAuth Agent Skills

These prompts work in Claude Code, Cursor, Codex and GitHub Copilot after you install `lumoauth/agent-skills`.

You do not need to name a skill in your prompt. Your agent reads the task and loads the matching directory from `skills/`. Each prompt below names the skill directory that it triggers so that you can also install a single skill with `--skill <name>`.

Every prompt uses fictional names such as `acme-corp` and `Northwind Labs`. Replace them with your own organization slug, region and routes, or let the agent ask you for each missing value.

## Setup by coding agent

| Coding agent | Install skills | Optional: connect the LumoAuth MCP server |
|---|---|---|
| **Claude Code** | `npx skills add lumoauth/agent-skills --skill '*' -a claude-code` or `/plugin install lumoauth --marketplace lumoauth/agent-skills` | `claude mcp add --transport http lumoauth https://app.lumoauth.dev/mcp`, then run `/mcp` and select `lumoauth` |
| **Cursor** | `npx skills add lumoauth/agent-skills --skill '*'` | Add `{"mcpServers": {"lumoauth": {"url": "https://app.lumoauth.dev/mcp"}}}` to `.cursor/mcp.json` |
| **Codex** | `npx skills add lumoauth/agent-skills --skill '*'` | `codex mcp add lumoauth --url https://app.lumoauth.dev/mcp`, then `codex mcp login lumoauth` |
| **GitHub Copilot (VS Code)** | `npx skills add lumoauth/agent-skills --skill '*'` | Add `{"servers": {"lumoauth": {"type": "http", "url": "https://app.lumoauth.dev/mcp"}}}` to `.vscode/mcp.json` |

For an organization in the EU region, replace `https://app.lumoauth.dev/mcp` with `https://eu.app.lumoauth.dev/mcp`.

## Start here when you are unsure

**Skill:** `lumoauth-getting-started` (pairs with `lumoauth-cli`)

```text
Use lumoauth-getting-started. Check this repository, tell me which LumoAuth SDK package fits this stack, verify my organization slug against the discovery document, and ask me for any missing values before changing code.
```

## Framework prompts

### Next.js

**Skill:** `lumoauth-nextjs` (package: `@lumoauth/nextjs`)

```text
Add LumoAuth sign-in and server-side sessions to this Next.js App Router app with @lumoauth/nextjs. Create the auth route handler, protect /dashboard with lumoAuthMiddleware, add UserButton to the header, and add a profile page that uses UserProfile. Ask me for my organization slug and client ID before editing .env.local.
```

### FastAPI

**Skill:** `lumoauth-fastapi` (package: `lumoauth[fastapi]`)

```text
Add LumoAuth sign-in and route protection to this FastAPI app with lumoauth[fastapi]. Mount lumo_auth_router with SessionMiddleware, protect /account with get_current_user, check the reports.read permission with the LumoAuth client, and validate bearer tokens on /api/reports with require_access_token. Ask me for any missing settings.
```

### Go

**Skill:** `lumoauth-go` (module: `github.com/lumoauth/lumo-auth-go`)

```text
Add LumoAuth sign-in and API token verification to this Go service with github.com/lumoauth/lumo-auth-go. Set up NewWebAuth for browser sign-in with PKCE and cookie sessions, protect /dashboard with RequireAuth, and validate bearer tokens on /api/v1/* with RequireAccessToken.
```

### Spring Boot

**Skill:** `lumoauth-spring-boot` (artifact: `io.lumoauth:lumo-auth-spring-boot-starter`)

```text
Add LumoAuth sign-in and permission checks to this Spring Boot app with io.lumoauth:lumo-auth-spring-boot-starter. Configure lumoauth.* in application.yml, protect /api/invoices with LumoAuthTokenIntrospector, and require @RequirePermission("invoices.write") on the create endpoint.
```

### ASP.NET Core

**Skill:** `lumoauth-aspnetcore` (package: `LumoAuth.AspNetCore`)

```text
Add LumoAuth to this ASP.NET Core app with LumoAuth.AspNetCore. Configure the LumoAuth section in appsettings.json, add browser sign-in with AddLumoAuthWebAppAuthentication, validate bearer tokens on /api with AddLumoAuthBearer, and protect the billing endpoints with [RequirePermission("billing.manage")].
```

### Laravel

**Skill:** `lumoauth-laravel` (package: `lumoauth/laravel`)

```text
Add LumoAuth sign-in and permission checks to this Laravel app with lumoauth/laravel. Publish config/lumoauth.php, add the lumoauth_sub column for signed-in users, add PKCE sign-in and callback routes, and protect the admin routes with the lumoauth.permission middleware.
```

### Symfony

**Skill:** `lumoauth-symfony` (package: `lumoauth/symfony-bundle`)

```text
Add LumoAuth to this Symfony app with lumoauth/symfony-bundle. Register the LumoAuth client, configure LumoAuthAccessTokenHandler on the API firewall in security.yaml, and check the invoices.read permission in a voter with #[IsGranted].
```

> Other framework skills in `lumoauth/agent-skills`: `lumoauth-react`, `lumoauth-vue`, `lumoauth-angular`, `lumoauth-react-native`, `lumoauth-express`, `lumoauth-node-backend`, `lumoauth-python` and `lumoauth-php`.

## Feature prompts

### AI agent identity

**Skill:** `lumoauth-agent-identity` (related: `lumoauth-agent-frameworks`, `lumoauth-aauth`)

```text
Give this worker its own LumoAuth agent identity instead of a shared API key. Show me the command to register the agent with private_key_jwt and a daily budget policy, request a scoped token, and check the invoices.read capability through the Ask API before each tool call.
```

### Push approval for agent actions

**Skill:** `lumoauth-agent-approvals`

```text
Make this AI agent require push approval on a reviewer's phone before it runs the send_payment tool. Add approvals.require (or require_approval in Python), include the recipient and amount in the approval prompt, and block the tool call unless the status is approved.
```

### Protect an MCP server

**Skill:** `lumoauth-mcp-server` (related: `lumoauth-mcp-client`)

```text
Protect this MCP server with LumoAuth using lumoauth-fastmcp (Python) or @lumoauth/mcp (TypeScript). Serve RFC 9728 protected resource metadata, return a 401 WWW-Authenticate challenge without a token, require the invoices:refund scope on the refund tool, and show me how to verify it with lumo mcp test.
```

### Enterprise SSO

**Skill:** `lumoauth-enterprise-sso`

```text
Help me set up SAML 2.0 enterprise SSO so that employees at Northwind Labs (northwind-labs.example) can sign in with Okta. List the LumoAuth SP entity ID, ACS URL and attribute mappings that I need to enter in Okta, and explain how email-domain routing works without changing my app's OIDC code.
```

### SCIM provisioning

**Skill:** `lumoauth-scim`

```text
Guide me through enabling inbound SCIM 2.0 provisioning from Microsoft Entra ID into my LumoAuth organization. Show me the exact /orgs/{orgId}/api/v1/scim2.0 base URL, how to create the provisioning bearer token, which policy flags to set for deprovisioning, and how to test /Users and /Groups with curl.
```

### Webhooks

**Skill:** `lumoauth-webhooks`

```text
Add a LumoAuth webhook endpoint at POST /webhooks/lumoauth in this app. Verify the HMAC-SHA256 signature in X-LumoAuth-Signature using X-LumoAuth-Timestamp to reject replays, handle user.created and user.deleted idempotently with X-LumoAuth-Delivery, and show me how to test it locally with lumo tunnel.
```

### LumoAuth MCP management server

**Skill:** `lumoauth-mcp-management`

```text
Connect to the LumoAuth MCP server and run whoami to confirm my organization. Then show me the exact create_application arguments before creating a public application named "Northwind Portal" with the redirect URI http://localhost:3000/auth/callback and the origin http://localhost:3000, and write its client ID to .env.local.
```

### More feature skills that you can ask for

| Task | Skill directory |
|---|---|
| Passkeys, MFA and adaptive MFA | `lumoauth-mfa-passkeys` |
| Roles, attribute rules and Zanzibar relationships | `lumoauth-authorization`, `lumoauth-rbac`, `lumoauth-abac`, `lumoauth-rebac` |
| Token exchange, cross-app access and token vault | `lumoauth-agent-delegation` |
| Agent governance, kill switch and tracing | `lumoauth-agent-governance` |
| Customer organizations for B2B SaaS | `lumoauth-b2b-saas` |
| Audit logs and GDPR requests | `lumoauth-audit-compliance` |
| Migrate users from Auth0, Clerk, Okta, Cognito or Firebase Auth | `lumoauth-migrate` |
