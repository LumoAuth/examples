#:sdk Microsoft.NET.Sdk.Web
#:package LumoAuth.AspNetCore@1.7.0
#:property PublishAot=false

// An ASP.NET Core API that personal agents call. LumoAuth verifies the
// Poppy-Session header of each request before the endpoint runs.
//
//   dotnet run personal-agents/verify-a-session/csharp/OrdersApi.cs
//
// PUBLIC_ORIGIN is the address that agents call, for example
// https://shop.example.com.
using LumoAuth.AspNetCore;
using LumoAuth.AspNetCore.Poppy;
using LumoAuth.Models;

var builder = WebApplication.CreateBuilder(args);

// The package reads the "LumoAuth" section. These lines fill it from the
// same variables as the other versions of this recipe.
builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
{
    ["LumoAuth:ClientId"] = Environment.GetEnvironmentVariable("LUMOAUTH_CLIENT_ID"),
    ["LumoAuth:ClientSecret"] = Environment.GetEnvironmentVariable("LUMOAUTH_CLIENT_SECRET"),
    ["LumoAuth:Poppy:PublicOrigin"] = Environment.GetEnvironmentVariable("PUBLIC_ORIGIN") ?? "http://localhost:3000",
});
builder.Services.AddLumoAuth(builder.Configuration);

var app = builder.Build();
// A refused request never reaches an endpoint: the agent receives the
// response that LumoAuth worded, unchanged.
app.UsePoppySessions();

app.MapGet("/api/orders", (HttpContext http) =>
{
    PoppyVerification who = http.GetPoppyVerification()!;
    return Results.Ok(new
    {
        agent = who.ClientId,
        user = who.UserId,
        session = who.Session!.Id,
        account = who.Account!.Sub,
        orders = Array.Empty<object>(),
    });
}).RequirePoppySession("orders:read");

app.Run($"http://localhost:{Environment.GetEnvironmentVariable("PORT") ?? "3000"}");
