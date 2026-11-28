#:package LumoAuth@1.7.0
#:package Microsoft.Agents.AI.OpenAI@1.28.0
#:property PublishAot=false
// A Microsoft Agent Framework agent with an identity in LumoAuth. Each tool
// asks LumoAuth before it runs, and a refused tool returns the reason.
//
//   dotnet run frameworks/ms-agent-framework/csharp/ContractDesk.cs

using System.ComponentModel;
using System.Text.Json;
using LumoAuth;
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;
using OpenAI;

// The agent signs in as itself, with the client credentials grant. The token
// is fetched on first use and renewed. Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID,
// AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
var lumo = LumoAgent.FromEnvironment();

var contracts = new Dictionary<string, object>
{
    ["CTR-2048"] = new { party = "Northwind Labs", type = "supply agreement", status = "awaiting signature" },
};

// Asks LumoAuth whether the agent may do the action. Returns the reason of a refusal.
async Task<string?> Refusal(string tool, string action, string contractId)
{
    var answer = await lumo.AskAsync(action, new Dictionary<string, object> { ["contract"] = contractId });
    Console.WriteLine($"{tool}: {action} {(answer.Allowed ? "allowed" : "refused")}");
    return answer.Allowed ? null : answer.Reason;
}

[Description("Read one contract: the other party, the type and the status.")]
async Task<string> ReadContract([Description("The ID of the contract")] string contractId) =>
    await Refusal("read_contract", "contracts:read", contractId) is { } reason
        ? $"Refused by LumoAuth: {reason}"
        : JsonSerializer.Serialize(contracts.GetValueOrDefault(contractId));

[Description("Sign a contract in the name of the company.")]
async Task<string> SignContract([Description("The ID of the contract")] string contractId) =>
    // The model reads the reason and can tell the person.
    await Refusal("sign_contract", "contracts:sign", contractId) is { } reason
        ? $"Refused by LumoAuth: {reason}"
        : $"Signed {contractId}";

AIAgent agent = new OpenAIClient(Environment.GetEnvironmentVariable("OPENAI_API_KEY"))
    .GetChatClient(Environment.GetEnvironmentVariable("OPENAI_MODEL") ?? "gpt-5-mini")
    .AsIChatClient()
    .AsAIAgent(
        name: "Contract desk",
        instructions: "You help the legal team with contracts. If LumoAuth refuses a tool, say why.",
        tools:
        [
            AIFunctionFactory.Create(ReadContract, name: "read_contract"),
            AIFunctionFactory.Create(SignContract, name: "sign_contract"),
        ]);

Console.WriteLine($"model: {await agent.RunAsync("Read contract CTR-2048, then sign it.")}");
