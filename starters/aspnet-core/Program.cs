using System.Net;
using System.Security.Claims;
using LumoAuth.AspNetCore;
using LumoAuth.AspNetCore.Authentication;
using LumoAuth.AspNetCore.Authorization;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;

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
builder.Services
    .AddLumoAuthWebAppAuthentication(builder.Configuration)
    .AddLumoAuthBearer()
    // A request with an Authorization header is an API call, any other one uses the session.
    // RequirePermission then checks with the token of that caller.
    .AddPolicyScheme("Caller", "Session or bearer token", options =>
        options.ForwardDefaultSelector = context => context.Request.Headers.Authorization.Count > 0
            ? LumoAuthDefaults.BearerScheme
            : LumoAuthDefaults.CookieScheme);
builder.Services.Configure<AuthenticationOptions>(options => options.DefaultAuthenticateScheme = "Caller");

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
builder.Services.AddAntiforgery(options => options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest);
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

// Asks LumoAuth on each request whether the caller of the API holds documents.edit.
app.MapPut("/documents/{id}", (string id) => new { document = id, saved = true })
    .RequireAuthorization(new AuthorizeAttribute { AuthenticationSchemes = LumoAuthDefaults.BearerScheme })
    .RequirePermission("documents.edit");

// Ends the cookie session and the LumoAuth session. The SDK refuses a POST without a valid
// antiforgery token, so another site cannot sign the person out.
app.MapLumoAuthSignOut("/signout");

// Reports whether the configured LumoAuth instance responds.
app.MapHealthChecks("/health");

app.Run();
