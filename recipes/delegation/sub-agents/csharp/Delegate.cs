#:package LumoAuth@1.7.0
#:property PublishAot=false
// A parent agent acts for a person, and hands part of the work to a
// sub-agent with fewer rights. The token of the sub-agent records the chain.
//
//   dotnet run delegation/sub-agents/csharp/Delegate.cs

using LumoAuth;
using LumoAuth.Errors;
using LumoAuth.Resources;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
using var planner = LumoAgent.FromEnvironment();
using var finder = new LumoAgent(new LumoAgentOptions
{
    ClientId = Environment.GetEnvironmentVariable("SUB_AGENT_CLIENT_ID"),
    ClientSecret = Environment.GetEnvironmentVariable("SUB_AGENT_CLIENT_SECRET"),
});

// The parent acts for the person, with both scopes that the person allowed.
var chain = new DelegationChain(planner, "");
chain.SetUserToken("jordan", Environment.GetEnvironmentVariable("USER_ACCESS_TOKEN")!);
await chain.ExchangeAsync("jordan", ["calendar:read", "calendar:write"]);

// The sub-agent sends its own token to the parent. The parent passes on
// only the scope that the work needs.
var finderToken = await finder.GetAccessTokenAsync();
var token = await chain.DelegateToSubAgentAsync("jordan", finderToken, ["calendar:read"]);
Console.WriteLine($"subject: {DelegationResource.TokenSubject(token)} (the person)");
// The actors, from the agent that acts now back to the first one.
Console.WriteLine($"chain: {string.Join(", ", DelegationChain.ActorChain(token))}");

// More than the sub-agent may do, or more than the parent holds: LumoAuth refuses.
foreach (var scope in new[] { "calendar:write", "contacts:read" })
{
    try
    {
        await chain.DelegateToSubAgentAsync("jordan", finderToken, [scope]);
        Console.WriteLine($"{scope} for the sub-agent: granted");
    }
    catch (LumoAuthApiException error)
    {
        Console.WriteLine($"{scope} for the sub-agent: refused ({error.Code})");
    }
}
