#:package LumoAuth@1.8.0
#:property PublishAot=false
// Ask a person to approve one payment, not payments in general. The access
// token then carries that payment, and the payments API reads it.
//
//   dotnet run oauth/authorization-details/csharp/Pay.cs

using System.Net;
using System.Text.Json;
using System.Web;
using LumoAuth;
using LumoAuth.Errors;
using LumoAuth.Models;
using LumoAuth.Tokens;
using LumoAuth.Web;

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
var lumo = LumoAuthClient.FromEnvironment();
var clientId = Environment.GetEnvironmentVariable("CLIENT_ID")!;
var clientSecret = Environment.GetEnvironmentVariable("CLIENT_SECRET")!;
var redirectUri = Environment.GetEnvironmentVariable("REDIRECT_URI") ?? "http://localhost:3000/callback";

var pkce = Pkce.Generate();
var state = Pkce.RandomToken(16);

string AuthorizeUrl(object[] details) => lumo.Auth.AuthorizationUrl(new AuthorizationUrlRequest(clientId, redirectUri)
{
    Scope = "openid",
    State = state,
    CodeChallenge = pkce.Challenge,
    AuthorizationDetails = details,
});

// The payments API. It verifies the token, then looks for a detail that
// covers exactly this action on exactly this invoice.
var verifier = new AccessTokenVerifier(new AccessTokenVerifierOptions { Issuer = lumo.Issuer, Resource = clientId });
async Task PaymentsApi(string token, string action, string invoice)
{
    var claims = await verifier.VerifyAsync(token);
    var allowed = claims.AuthorizationDetails.Any(d =>
        Member(d, "type") == "payment_initiation" && Member(d, "identifier") == invoice && Actions(d).Contains(action));
    Console.WriteLine($"payments API: {action} {invoice} -> {(allowed ? "allowed" : "refused")}");
}

// 1. The type does not list the action "refund". LumoAuth refuses the request
//    before anybody signs in, and sends the error to the redirect address.
using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
using var early = await http.GetAsync(AuthorizeUrl(Payment("INV-2048", "refund")));
Console.WriteLine($"asking for a refund: {HttpUtility.ParseQueryString(early.Headers.Location!.Query)["error"]}");

// 2. The person signs in and approves this one payment.
using var listener = new HttpListener();
listener.Prefixes.Add(new Uri(redirectUri).GetLeftPart(UriPartial.Authority) + "/");
listener.Start();
Console.WriteLine($"Open this address in a browser, sign in and approve:\n{AuthorizeUrl(Payment("INV-2048", "initiate", "status"))}\n");
var context = await listener.GetContextAsync();
var callback = context.Request.QueryString;
context.Response.Close("Done. You can close this tab."u8.ToArray(), willBlock: true);
listener.Stop();
if (callback["state"] != state || callback["code"] is not { } code)
{
    Console.WriteLine($"No code: {callback["error"]}");
    return 1;
}

var tokens = await lumo.Auth.ExchangeCodeAsync(new CodeExchangeRequest(code, redirectUri, clientId)
{
    ClientSecret = clientSecret,
    CodeVerifier = pkce.Verifier,
});
Console.WriteLine($"approved: {Text(tokens.AuthorizationDetails)}");

// 3. The payments API reads the details from the access token.
await PaymentsApi(tokens.AccessToken, "initiate", "INV-2048");
await PaymentsApi(tokens.AccessToken, "initiate", "INV-9999");

// 4. A token request may ask for less. This token can only read the status.
var narrowed = await lumo.Auth.RefreshTokenAsync(new RefreshTokenRequest(tokens.RefreshToken!, clientId, clientSecret)
{
    AuthorizationDetails = Payment("INV-2048", "status"),
});
Console.WriteLine($"a token for less: {Text(narrowed.AuthorizationDetails)}");
await PaymentsApi(narrowed.AccessToken, "initiate", "INV-2048");

// 5. It can never ask for more than the person approved.
try
{
    await lumo.Auth.RefreshTokenAsync(new RefreshTokenRequest(narrowed.RefreshToken!, clientId, clientSecret)
    {
        AuthorizationDetails = Payment("INV-9999", "initiate", "status"),
    });
    Console.WriteLine("a token for another invoice: issued");
}
catch (LumoAuthApiException error)
{
    Console.WriteLine($"a token for another invoice: {error.Code}");
}
return 0;

static object[] Payment(string invoice, params string[] actions) =>
    [new { type = "payment_initiation", actions, identifier = invoice }];

static string? Member(JsonElement detail, string name) =>
    detail.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

static string[] Actions(JsonElement detail) =>
    detail.TryGetProperty("actions", out var list) ? [.. list.EnumerateArray().Select(a => a.GetString()!)] : [];

static string Text(IReadOnlyList<JsonElement> details) => details.Count == 0
    ? "nothing"
    : string.Join("; ", details.Select(d => $"{Member(d, "type")} {string.Join(", ", Actions(d))} on {Member(d, "identifier")}"));
