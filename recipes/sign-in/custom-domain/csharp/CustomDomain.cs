#:package LumoAuth@1.7.0
#:property PublishAot=false
// Point the SDK at the custom domain of your organization, and compare its
// addresses with the discovery document that LumoAuth serves there.
//
//   dotnet run sign-in/custom-domain/csharp/CustomDomain.cs
using System.Text.Json;
using LumoAuth;
using LumoAuth.Models;

// One option. With a custom domain, no address carries /orgs/<organization>,
// and the base URL and the organization are not used. Without one, the SDK
// uses the platform address. (The SDK also reads LUMOAUTH_CUSTOM_DOMAIN by itself.)
var lumo = new LumoAuthClient(new LumoAuthOptions
{
    CustomDomain = Environment.GetEnvironmentVariable("LUMOAUTH_CUSTOM_DOMAIN"),
    // This program only builds addresses, so it needs no API key.
    CredentialOptional = true,
});

var issuer = lumo.Issuer;
var url = lumo.Auth.AuthorizationUrl(new AuthorizationUrlRequest(
    Environment.GetEnvironmentVariable("LUMOAUTH_CLIENT_ID")!, "http://localhost:3000/auth/callback"));
var signIn = url.Split('?')[0];
Console.WriteLine($"Issuer: {issuer}");
Console.WriteLine($"Sign-in address: {signIn}");

// The issuer names the place of the discovery document, on both kinds of address.
var discovery = $"{issuer}/.well-known/openid-configuration";
using var http = new HttpClient();
var metadata = JsonDocument.Parse(await http.GetStringAsync(discovery)).RootElement;
Console.WriteLine($"Discovery document: {discovery}");
Console.WriteLine($"Same issuer in the discovery document: {(metadata.GetProperty("issuer").GetString() == issuer ? "yes" : "no")}");
Console.WriteLine($"Same sign-in address in the discovery document: {(metadata.GetProperty("authorization_endpoint").GetString() == signIn ? "yes" : "no")}");
