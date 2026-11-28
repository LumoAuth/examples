#:package LumoAuth@1.7.0
#:property PublishAot=false
// List users page by page with the request method of the SDK, which sends
// your credentials. The SDK has no method of its own for this list.
//
//   dotnet run operations/any-endpoint/csharp/ListUsers.cs

using System.Text.Json.Serialization;
using LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
var lumo = LumoAuthClient.FromEnvironment();

var search = Environment.GetEnvironmentVariable("SEARCH") ?? "@contractors.example.com";

var total = 0;
for (var page = 1; ; page++)
{
    // OrgPath() adds the /orgs/{orgId}/api/v1 part of the path. An error
    // status becomes one of the typed exceptions of the SDK.
    var path = lumo.OrgPath("/admin/users")
        + $"?search={Uri.EscapeDataString(search)}&sortBy=email&sortDir=ASC&page={page}&limit=2";
    var answer = (await lumo.RequestAsync<UsersPage>("GET", path))!;
    Console.WriteLine($"page {page} of {answer.Pagination.TotalPages}");
    foreach (var user in answer.Data)
    {
        Console.WriteLine($"  {user.Email} ({user.Name})");
    }
    total += answer.Data.Count;
    if (!answer.Pagination.HasNextPage)
    {
        break;
    }
}

Console.WriteLine($"{total} users");

// The parts of the answer that the program reads. The SDK matches the JSON
// names exactly, so each property names its field.
record User([property: JsonPropertyName("email")] string Email, [property: JsonPropertyName("name")] string? Name);

record Pagination([property: JsonPropertyName("totalPages")] int TotalPages, [property: JsonPropertyName("hasNextPage")] bool HasNextPage);

record UsersPage([property: JsonPropertyName("data")] List<User> Data, [property: JsonPropertyName("pagination")] Pagination Pagination);
