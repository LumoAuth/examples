#:package LumoAuth@1.7.0
#:property PublishAot=false
// An agent gets an AAuth token for one API and signs a request with its own
// key. The API, which AAuth calls the resource, verifies the token and the
// signature. One program plays both parts, so that you can read the whole
// exchange in one file.
//
//   dotnet run agents/aauth-signed-requests/csharp/SignedRequests.cs

using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using LumoAuth.AAuth;

var agentId = Environment.GetEnvironmentVariable("AAUTH_AGENT") ?? "https://supplier-lookup.example.com";
var resourceId = Environment.GetEnvironmentVariable("AAUTH_RESOURCE") ?? "https://suppliers.example.com";
const string KeyId = "key-1";
var agentKey = Environment.GetEnvironmentVariable("LUMOAUTH_AGENT_PRIVATE_KEY")!;

// Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
using var agent = new AAuthClient(new AAuthClientOptions { AgentIdentifier = agentId, PrivateKeyPem = agentKey, Kid = KeyId });
var http = new HttpClient();
string Segment(object value) => Convert.ToBase64String(JsonSerializer.SerializeToUtf8Bytes(value)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

// ----- The agent -----

// 1. The agent token says which key signs the requests of the agent. The
//    agent signs this JWT itself, with a key of its registered key set.
string AgentToken()
{
    var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    var header = new Dictionary<string, object> { ["typ"] = "agent+jwt", ["alg"] = "EdDSA", ["kid"] = KeyId };
    var claims = new Dictionary<string, object>
    {
        ["iss"] = agentId,
        ["sub"] = $"{agentId}/session/main",
        ["aud"] = agent.Issuer,
        ["iat"] = now,
        ["exp"] = now + 300,
        ["jti"] = Guid.NewGuid().ToString(),
        ["cnf"] = new { jwk = agent.PublicJwk },
    };
    var input = $"{Segment(header)}.{Segment(claims)}";
    var signature = AAuthPrivateKey.FromPem(agentKey).Sign(Encoding.ASCII.GetBytes(input));
    return $"{input}.{Convert.ToBase64String(signature).TrimEnd('=').Replace('+', '-').Replace('/', '_')}";
}

// ----- The resource -----

// 2. The resource asks LumoAuth for a resource token. The token names the
//    agent, the key of the agent and the scope that the resource allows.
//    The resource signs this request with its own key.
async Task<string> ResourceToken(string agentIdentifier, string agentKeyThumbprint)
{
    var url = $"{agent.Issuer}/aauth/resource/token";
    var body = JsonSerializer.SerializeToUtf8Bytes(new { resource = resourceId, agent = agentIdentifier, agent_jkt = agentKeyThumbprint, scope = "suppliers:read" });
    var headers = AAuthSigner.SignRequest(Environment.GetEnvironmentVariable("RESOURCE_PRIVATE_KEY")!, "POST", url, SignOptions.ForBody(body));
    var request = new HttpRequestMessage(HttpMethod.Post, url) { Content = new ByteArrayContent(body) };
    foreach (var (name, value) in headers)
    {
        if (!request.Headers.TryAddWithoutValidation(name, value)) request.Content.Headers.TryAddWithoutValidation(name, value);
    }
    var answer = await http.SendAsync(request);
    var text = await answer.Content.ReadAsStringAsync();
    if (!answer.IsSuccessStatusCode) throw new InvalidOperationException($"The resource token was refused: {(int)answer.StatusCode} {text}");
    return JsonDocument.Parse(text).RootElement.GetProperty("resource_token").GetString()!;
}

// 5. The resource verifies a request. It checks the auth token, the digest
//    of the body, and that the key of the token signed this request.
async Task<string> VerifyRequest(string method, string url, Dictionary<string, string> headers, byte[] body)
{
    AAuthClaims claims;
    try
    {
        var token = headers["Authorization"]["Bearer ".Length..];
        claims = await AAuthVerifier.VerifyAuthTokenAsync(token, new VerifyOptions(agent.Issuer, resourceId));
    }
    catch (Exception error)
    {
        return $"refused: {error.Message}";
    }

    if (headers["Content-Digest"] != AAuthSigner.ContentDigestSha256(body)) return "refused: the body does not match its digest";

    // The signature must cover the parts that matter, and it must be recent.
    var input = Regex.Match(headers["Signature-Input"], "^sig1=\\(([^)]*)\\);created=(\\d+);nonce=\"[^\"]+\"$");
    if (!input.Success) return "refused: the signature input has an unknown form";
    var components = input.Groups[1].Value.Replace("\"", "").Split(' ');
    foreach (var name in new[] { "@method", "@authority", "@path", "content-digest", "authorization" })
    {
        if (!components.Contains(name)) return $"refused: the signature does not cover {name}";
    }
    if (Math.Abs(DateTimeOffset.UtcNow.ToUnixTimeSeconds() - long.Parse(input.Groups[2].Value)) > 60) return "refused: the signature is too old";

    // The SDK rebuilds the text that the agent signed, from the request as it
    // arrived, and checks it with the key of the token.
    try
    {
        claims.VerifyProofOfPossession(new IncomingRequest(method, new Uri(url), headers, body));
    }
    catch (Exception)
    {
        return "refused: the signature does not fit the key of the token";
    }

    return $"accepted, agent {claims.Agent}, scope {claims.Scope}";
}

// ----- The exchange -----

// 3. The agent sends both tokens to LumoAuth in a signed request, and
//    receives an auth token for this resource. The token carries its key.
//    The scope of the auth token comes from the resource token.
var authorization = await agent.RequestAuthTokenAsync(
    await ResourceToken(agentId, agent.PublicJwkThumbprint),
    "suppliers:read",
    AgentToken());
if (authorization.AuthorizationRequired) throw new InvalidOperationException("A person must approve first. See \"Before you start\".");
Console.WriteLine($"auth token: {authorization.TokenType}, valid for {authorization.ExpiresIn} seconds");

// 4. The agent signs one request: the method, the address, the digest of the
//    body and the Authorization header.
var url = $"{resourceId}/v1/suppliers/search";
var body = Encoding.UTF8.GetBytes("{\"name\":\"Northwind Labs\"}");
var bearer = $"Bearer {authorization.AuthToken}";
var headers = agent.SignRequest("POST", url, new SignOptions { Body = body, Authorization = bearer });
headers["Authorization"] = bearer;
Console.WriteLine($"signed: {Regex.Match(headers["Signature-Input"], "\\(([^)]*)\\)").Groups[1].Value.Replace("\"", "")}");

Console.WriteLine($"request as signed: {await VerifyRequest("POST", url, headers, body)}");

// 6. Somebody changes the body on the way. The signature still covers the
//    old digest, so the resource refuses the request.
var changed = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(body).Replace("Northwind Labs", "Northwind Labz"));
Console.WriteLine($"request after a change: {await VerifyRequest("POST", url, headers, changed)}");
