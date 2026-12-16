#:package LumoAuth@1.8.0
#:package LumoAuth.ApiClient@1.6.0
// List users page by page with the generated client, which the SDK sets up
// with your credentials. The hand-written SDK has no call for this list.
//
//   dotnet run operations/any-endpoint/csharp/ListUsersApiClient.cs

using LumoAuth;
using LumoAuth.ApiClient.Api;
using LumoAuth.ApiClient.Client;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
var lumo = LumoAuthClient.FromEnvironment();

// The SDK gives the base URL and the header with the API key.
var settings = await lumo.ApiClientConfigAsync();
var configuration = new Configuration { BasePath = settings.BasePath };
foreach (var (name, value) in settings.DefaultHeaders)
{
    configuration.DefaultHeaders[name] = value;
}

// One class for each group of endpoints.
var users = new AdminUsersApi(settings.HttpClient, configuration);
var search = Environment.GetEnvironmentVariable("SEARCH") ?? "@contractors.example.com";

var total = 0;
for (var page = 1; ; page++)
{
    // The answer is a ListUsersResponse object, with typed properties.
    var answer = await users.ListUsersAsync(
        lumo.OrgId!, page: page, limit: 2, search: search, sortBy: "email", sortDir: "ASC");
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
