#:package LumoAuth@1.7.0
#:property PublishAot=false
// The agent reads its capabilities once, then checks each tool without a
// network call.
//
//   dotnet run agents/local-capability-checks/csharp/GuardTools.cs

using LumoAuth;
using LumoAuth.Errors;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
var agent = LumoAgent.FromEnvironment();

// The only request of the program. The agent keeps the answer.
var capabilities = await agent.CapabilitiesAsync();
Console.WriteLine($"capabilities: {string.Join(", ", capabilities)}");

var tools = new (string Name, string Capability)[]
{
    ("refund_invoice", "invoices:refund"),
    ("read_customer", "customers:read"),
    ("delete_customer", "customers:delete"),
};

foreach (var tool in tools)
{
    try
    {
        // RequireCapabilityAsync matches as the server does: invoices:* covers invoices:refund.
        await agent.RequireCapabilityAsync(tool.Capability);
        Console.WriteLine($"{tool.Name}: ran");
    }
    catch (LumoAuthPermissionDeniedException)
    {
        Console.WriteLine($"{tool.Name}: refused");
    }
}
