#:package LumoAuth@1.7.0
#:property PublishAot=false
// Set attributes on a person and on three records, then ask LumoAuth which
// records the person may read.
//
//   dotnet run authorization/attribute-policies/csharp/ReadRecords.cs

using LumoAuth;
using LumoAuth.Models;

// These calls take the access token of a signed-in person, not an API key.
var lumo = new LumoAuthClient(new LumoAuthOptions
{
    AccessToken = Environment.GetEnvironmentVariable("USER_ACCESS_TOKEN"),
});

var department = Environment.GetEnvironmentVariable("DEPARTMENT") ?? "cardiology";

// The policies read stored values. An administrator sets them.
var me = await lumo.Abac.MyAttributesAsync();
await lumo.Abac.SetUserAttributeAsync(me["user_id"].GetString()!, "department", department);
await lumo.Abac.SetResourceAttributeAsync("record", "rec-1001", "record_department", "cardiology");
await lumo.Abac.SetResourceAttributeAsync("record", "rec-2001", "record_department", "oncology");
await lumo.Abac.SetResourceAttributeAsync("record", "rec-1002", "record_department", "cardiology");
await lumo.Abac.SetResourceAttributeAsync("record", "rec-1002", "legal_hold", true);
Console.WriteLine($"department of the caller: {department}");

var checks = new[] { "rec-1001", "rec-2001", "rec-1002" }
    .Select(resourceId => new AbacCheck("record", "read", resourceId))
    .ToList();

// The request names the resource and the action. The answer is about the caller.
foreach (var check in checks)
{
    var decision = await lumo.Abac.CheckAsync(check);
    Console.WriteLine($"read {check.ResourceId} -> {(decision.Allowed ? "allowed" : "denied")} ({decision.Reason})");
}

// One request for the three records.
var decisions = await lumo.Abac.CheckBulkAsync(checks);
var answers = decisions.Select(d => $"{d.ResourceId} {(d.Allowed ? "allowed" : "denied")}");
Console.WriteLine($"bulk: {string.Join(", ", answers)}");
