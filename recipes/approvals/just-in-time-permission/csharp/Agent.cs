#:package LumoAuth@1.7.0
#:property PublishAot=false
// An agent asks a person for a permission that it lacks, for one task.
//
//   dotnet run approvals/just-in-time-permission/csharp/Agent.cs

using LumoAuth;
using LumoAuth.Models;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
using var agent = LumoAgent.FromEnvironment();
var jit = new JitContext(agent);

// A task is the frame of the permission: the token works for this task only.
var task = await jit.CreateTaskAsync(new CreateTaskRequest { Name = "Pay invoice INV-7741", Type = "finance" });
Console.WriteLine($"task: {task.TaskId}");

// The agent may read invoices. Approval is outside its capabilities, so a
// person decides. The call waits for the decision, for 5 minutes at most.
Console.WriteLine("request: waiting for a person");
var request = await jit.RequestPermissionAsync(
    new { type = "invoices", actions = new[] { "approve" }, identifier = "INV-7741" },
    new JitContext.RequestOptions { Justification = "The vendor Northwind Labs asked for payment of INV-7741." });
Console.WriteLine($"request: {request.Status}");

if (request.IsApproved)
{
    // The token carries exactly the approved detail. Send it to the API that approves invoices.
    var token = await jit.TokenAsync(request.RequestId);
    Console.WriteLine($"token: {token[..12]}… valid for {request.GrantedTtl} seconds");
}

// The end of the task ends the permission: LumoAuth revokes the token.
await jit.CompleteTaskAsync();
Console.WriteLine("task: completed");
