#:sdk Microsoft.NET.Sdk.Web
#:package LumoAuth.AspNetCore@1.7.0
#:property PublishAot=false
// An API in ASP.NET Core with three routes: one for everybody, one for a
// valid access token, and one that needs the permission documents.edit.
//
//   dotnet run authorization/protect-routes/csharp/Api.cs
using System.Security.Claims;
using LumoAuth.AspNetCore;
using LumoAuth.AspNetCore.Authentication;
using LumoAuth.AspNetCore.Authorization;

var builder = WebApplication.CreateBuilder(args);
var permission = Environment.GetEnvironmentVariable("PERMISSION") ?? "documents.edit";
var port = Environment.GetEnvironmentVariable("PORT") ?? "3001";
builder.WebHost.UseUrls($"http://localhost:{port}");

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
builder.Services.AddLumoAuth(builder.Configuration);
// The bearer scheme asks LumoAuth who the token belongs to, and answers 401
// for a missing or refused token.
builder.Services.AddAuthentication(LumoAuthDefaults.BearerScheme).AddLumoAuthBearer();
builder.Services.AddAuthorization();

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();

app.MapGet("/public", () => new { message = "Hello, everybody." });
app.MapGet("/me", (ClaimsPrincipal user) => new { sub = user.FindFirstValue(ClaimTypes.NameIdentifier) })
    .RequireAuthorization();
// The check runs with the token of the caller, before the handler. A missing
// permission gives 403.
app.MapPut("/documents/{id}", (string id) => new { document = id, saved = true })
    .RequirePermission(permission);

app.Run();
