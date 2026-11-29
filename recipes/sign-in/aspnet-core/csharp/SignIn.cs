#:sdk Microsoft.NET.Sdk.Web
#:package LumoAuth.AspNetCore@1.7.0
#:property PublishAot=false
// An ASP.NET Core app with sign-in: the hosted sign-in page, a cookie
// session, a protected page, an API route for bearer tokens, and a sign-out
// that also ends the session at LumoAuth.
//
//   dotnet run sign-in/aspnet-core/csharp/SignIn.cs
using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using LumoAuth.AspNetCore;
using LumoAuth.AspNetCore.Authentication;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Caching.Memory;

var builder = WebApplication.CreateBuilder(args);

// LumoAuth sends the browser back to this address, so it must match the
// redirect URI of the application.
var appUrl = builder.Configuration["APP_URL"] ?? "https://localhost:5001";
builder.WebHost.UseUrls(appUrl);

// Registers the SDK. LUMOAUTH_URL and LUMOAUTH_ORG_ID name the organization.
// The app only signs people in, so it needs no API key.
builder.Services.AddLumoAuth(lumo => lumo.CredentialOptional = true);

// A cookie session and OpenID Connect sign-in for browsers. LumoAuth returns
// the code to /signin-lumoauth. The bearer scheme is for the API route.
var states = new MemoryCache(new MemoryCacheOptions());
builder.Services
    .AddLumoAuthWebAppAuthentication(
        login =>
        {
            login.ClientId = builder.Configuration["LUMOAUTH_CLIENT_ID"];
            login.ClientSecret = builder.Configuration["LUMOAUTH_CLIENT_SECRET"];
        },
        // The default `state` is too long for LumoAuth. See ShortState below.
        oidc => oidc.StateDataFormat = new ShortState(states))
    .AddLumoAuthBearer();
builder.Services.AddAuthorization();
// The sign-out form carries an antiforgery token, so that no other site can
// send it.
builder.Services.AddAntiforgery();

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

static IResult Html(string body) => Results.Content(body, "text/html; charset=utf-8");
static string Encode(string? text) => WebUtility.HtmlEncode(text ?? "");
// The hidden field with the antiforgery token, for a form of this app.
static string TokenField(IAntiforgery antiforgery, HttpContext context)
{
    var token = antiforgery.GetAndStoreTokens(context);
    return $"<input type=\"hidden\" name=\"{token.FormFieldName}\" value=\"{token.RequestToken}\">";
}

// A public page. It shows who is signed in, if anybody.
app.MapGet("/", (ClaimsPrincipal user, HttpContext context, IAntiforgery antiforgery) => Html(
    user.Identity?.IsAuthenticated == true
        ? $"<p>Signed in as {Encode(user.FindFirstValue("email"))}.</p>"
          + "<p><a href=\"/dashboard\">Dashboard</a></p>"
          + $"<form method=\"post\" action=\"/signout\">{TokenField(antiforgery, context)}<button>Sign out</button></form>"
        : "<p>Nobody is signed in.</p><p><a href=\"/signin\">Sign in</a></p>"));

// Sends the browser to the hosted sign-in page, then back to the dashboard.
app.MapGet("/signin", () => Results.Challenge(new AuthenticationProperties { RedirectUri = "/dashboard" }));

// A protected page. A browser with no session goes to the hosted sign-in page.
app.MapGet("/dashboard", (ClaimsPrincipal user) => Html(
    $"<h1>Dashboard</h1><p>User ID: {Encode(user.GetLumoAuthSubject())}</p>"
    + $"<p>Name: {Encode(user.FindFirstValue("name"))}</p><p><a href=\"/\">Home</a></p>"))
    .RequireAuthorization();

// An API route. It accepts an access token of LumoAuth and answers 401
// without one. The SDK asks LumoAuth who the token belongs to.
app.MapGet("/api/me", (ClaimsPrincipal user) => new
{
    sub = user.GetLumoAuthSubject(),
    email = user.FindFirstValue(ClaimTypes.Email),
})
    .RequireAuthorization(new AuthorizeAttribute { AuthenticationSchemes = LumoAuthDefaults.BearerScheme });

// Sign-out. The cookie scheme removes the session of the app. The OpenID
// Connect scheme then sends the browser to LumoAuth with the ID token. LumoAuth
// ends its session and returns to /signout-callback-lumoauth. Another site
// must not be able to sign a person out: a form without the antiforgery token
// of this app gets 403.
app.MapPost("/signout", async (HttpContext context, IAntiforgery antiforgery) =>
    await antiforgery.IsRequestValidAsync(context)
        ? Results.SignOut(
            new AuthenticationProperties { RedirectUri = "/" },
            [LumoAuthDefaults.CookieScheme, LumoAuthDefaults.OpenIdConnectScheme])
        : Results.StatusCode(StatusCodes.Status403Forbidden));

app.Run();

// Keeps the sign-in data of the OpenID Connect handler on the server and
// sends only a random key as `state`. The handler puts its data (the return
// address, the PKCE verifier, the correlation ID) into `state`, encrypted.
// That value is about 400 characters long, and LumoAuth accepts a `state` of
// at most 255 characters.
sealed class ShortState(IMemoryCache cache) : ISecureDataFormat<AuthenticationProperties>
{
    // A sign-in that takes longer than this starts again.
    static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);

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
        // Each key works once, so a callback cannot be used twice.
        cache.Remove(protectedText);
        return data;
    }
}
