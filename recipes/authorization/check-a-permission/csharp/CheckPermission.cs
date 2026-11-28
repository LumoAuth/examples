#:package LumoAuth@1.7.0
#:property PublishAot=false
// Ask LumoAuth whether a person holds a permission.
//
//   dotnet run authorization/check-a-permission/csharp/CheckPermission.cs

using LumoAuth;
using LumoAuth.Models;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
var lumo = LumoAuthClient.FromEnvironment();

var permission = Environment.GetEnvironmentVariable("PERMISSION") ?? "documents.edit";

foreach (var who in new[] { "EDITOR", "READER" })
{
    // The key asks about another person, so it names that person as the subject.
    var userId = Environment.GetEnvironmentVariable($"{who}_USER_ID")!;
    var allowed = await lumo.Permissions.CheckAsync(permission, CheckOptions.ForUser(userId));
    Console.WriteLine($"{who.ToLowerInvariant()}: {permission} -> {(allowed ? "allowed" : "denied")}");
}
