using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using LumoAuth.AspNetCore;
using LumoAuth.AspNetCore.Authentication;
using LumoAuth.AspNetCore.Authorization;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Caching.Memory;

var builder = WebApplication.CreateBuilder(args);

// LumoAuth sends the browser back to this address, so it must match the
// redirect URI registered on the application.
var appUrl = builder.Configuration["APP_URL"];
if (!string.IsNullOrWhiteSpace(appUrl))
{
    builder.WebHost.UseUrls(appUrl);
}
else if (string.IsNullOrWhiteSpace(builder.Configuration["urls"]))
{
    builder.WebHost.UseUrls("https://localhost:5001");
}

// Registers the LumoAuth SDK from the "LumoAuth" section and LUMOAUTH_* variables.
builder.Services.AddLumoAuth(builder.Configuration);

// Cookie session and OpenID Connect sign-in for browsers, plus bearer tokens for API routes.
var states = new MemoryCache(new MemoryCacheOptions());
builder.Services
    .AddLumoAuthWebAppAuthentication(
        builder.Configuration,
        // ASP.NET Core's default `state` exceeds LumoAuth's 255-character limit.
        oidc => oidc.StateDataFormat = new ShortState(states))
    .AddLumoAuthBearer();

// Also accept LUMOAUTH_CLIENT_ID and LUMOAUTH_CLIENT_SECRET when LumoAuth:Login is blank.
builder.Services.PostConfigure<LumoAuthLoginOptions>(login =>
{
    if (string.IsNullOrWhiteSpace(login.ClientId))
    {
        login.ClientId = builder.Configuration["LUMOAUTH_CLIENT_ID"];
    }
    if (string.IsNullOrWhiteSpace(login.ClientSecret))
    {
        login.ClientSecret = builder.Configuration["LUMOAUTH_CLIENT_SECRET"];
    }
});

builder.Services.AddAuthorization();
builder.Services.AddAntiforgery();
builder.Services.AddHealthChecks().AddLumoAuth();

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

static IResult Html(string body) => Results.Content(
    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
    + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
    + "<title>LumoAuth ASP.NET Core Starter</title>"
    + "<style>body{font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5}</style>"
    + "</head><body>" + body + "</body></html>",
    "text/html; charset=utf-8");

static string Encode(string? text) => WebUtility.HtmlEncode(text ?? "");

static string TokenField(IAntiforgery antiforgery, HttpContext context)
{
    var token = antiforgery.GetAndStoreTokens(context);
    return $"<input type=\"hidden\" name=\"{Encode(token.FormFieldName)}\" value=\"{Encode(token.RequestToken)}\">";
}

// Public home page. Shows the signed-in user or a link to sign in.
app.MapGet("/", (ClaimsPrincipal user, HttpContext context, IAntiforgery antiforgery) =>
{
    if (user.Identity?.IsAuthenticated == true)
    {
        var label = user.FindFirstValue("email")
            ?? user.FindFirstValue(ClaimTypes.Email)
            ?? user.GetLumoAuthSubject();
        return Html(
            $"<h1>LumoAuth ASP.NET Core Starter</h1>"
            + $"<p>Signed in as {Encode(label)}.</p>"
            + "<p><a href=\"/dashboard\">Dashboard</a> | <a href=\"/health\">Health</a></p>"
            + $"<form method=\"post\" action=\"/signout\">{TokenField(antiforgery, context)}<button type=\"submit\">Sign out</button></form>");
    }

    return Html(
        "<h1>LumoAuth ASP.NET Core Starter</h1>"
        + "<p>Nobody is signed in.</p>"
        + "<p><a href=\"/signin\">Sign in</a> | <a href=\"/health\">Health</a></p>");
});

// Sends the browser to the hosted sign-in page, then back to /dashboard.
app.MapGet("/signin", () =>
    Results.Challenge(new AuthenticationProperties { RedirectUri = "/dashboard" }));

// Protected browser page. Unauthenticated visitors redirect to LumoAuth.
app.MapGet("/dashboard", (ClaimsPrincipal user) => Html(
    "<h1>Dashboard</h1>"
    + $"<p>User ID: {Encode(user.GetLumoAuthSubject())}</p>"
    + $"<p>Name: {Encode(user.FindFirstValue("name"))}</p>"
    + $"<p>Email: {Encode(user.FindFirstValue("email") ?? user.FindFirstValue(ClaimTypes.Email))}</p>"
    + "<p><a href=\"/\">Home</a></p>"))
    .RequireAuthorization();

// Protected API endpoint for LumoAuth bearer access tokens.
app.MapGet("/api/me", (ClaimsPrincipal user) => new
{
    sub = user.GetLumoAuthSubject(),
    email = user.FindFirstValue(ClaimTypes.Email) ?? user.FindFirstValue("email"),
    roles = user.FindAll(LumoAuthDefaults.RoleClaimType).Select(c => c.Value).ToArray(),
})
    .RequireAuthorization(new AuthorizeAttribute { AuthenticationSchemes = LumoAuthDefaults.BearerScheme });

// Live RBAC permission check against LumoAuth for the signed-in principal.
app.MapPut("/documents/{id}", (string id) => new { document = id, saved = true })
    .RequirePermission("documents.edit");

// Ends both the cookie session and the LumoAuth session.
// Rejects requests without a valid antiforgery token to block logout CSRF.
app.MapPost("/signout", async (HttpContext context, IAntiforgery antiforgery) =>
    await antiforgery.IsRequestValidAsync(context)
        ? Results.SignOut(
            new AuthenticationProperties { RedirectUri = "/" },
            [LumoAuthDefaults.CookieScheme, LumoAuthDefaults.OpenIdConnectScheme])
        : Results.StatusCode(StatusCodes.Status403Forbidden));

// Reports whether the configured LumoAuth instance responds.
app.MapHealthChecks("/health");

app.Run();

// Keeps OpenID Connect sign-in state on the server and sends a 32-character key as `state`.
// ASP.NET Core's default encrypted `state` is around 400 characters, while LumoAuth allows at most 255.
sealed class ShortState(IMemoryCache cache) : ISecureDataFormat<AuthenticationProperties>
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);

    public string Protect(AuthenticationProperties data) => Protect(data, null);

    public string Protect(AuthenticationProperties data, string? purpose)
    {
        var key = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
        cache.Set(key, data, Lifetime);
        return key;
    }

    public AuthenticationProperties? Unprotect(string? protectedText) => Unprotect(protectedText, null);

    public AuthenticationProperties? Unprotect(string? protectedText, string? purpose)
    {
        if (protectedText is null || !cache.TryGetValue(protectedText, out AuthenticationProperties? data))
        {
            return null;
        }
        // Each key works once, so a callback cannot be replayed.
        cache.Remove(protectedText);
        return data;
    }
}
