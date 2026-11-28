#:package LumoAuth@1.7.0
#:property PublishAot=false
// Before each action, the agent asks LumoAuth whether it may do it.
//
//   dotnet run agents/ask-before-acting/csharp/AskBeforeActing.cs

using LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
var agent = LumoAgent.FromEnvironment();

var invoice = new Dictionary<string, object> { ["invoice"] = "INV-7741", ["amount"] = 120 };

foreach (var action in new[] { "invoices:read", "invoices:refund" })
{
    // The context describes this one action. LumoAuth passes it to your rules.
    var answer = await agent.AskAsync(action, invoice);
    // Raw holds every field of the answer, also the ones without a typed property.
    var decidedBy = answer.Raw.GetProperty("decided_by").GetString();
    Console.WriteLine($"{action}: {(answer.Allowed ? "allowed" : "denied")}, decided by {decidedBy}");
    Console.WriteLine($"  reason: {answer.Reason}");
    if (!answer.Allowed)
    {
        // The agent stops here. It can show the reason to the person.
        Console.WriteLine($"  audit ID: {answer.AuditId}");
    }
}
