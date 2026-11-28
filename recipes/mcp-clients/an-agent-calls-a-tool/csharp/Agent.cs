#:package LumoAuth@1.7.0
#:property PublishAot=false
// An agent gets a token for one MCP server and calls its tools.
//
//   dotnet run mcp-clients/an-agent-calls-a-tool/csharp/Agent.cs
//
// Start an MCP server first, in another terminal.

using System.Buffers.Text;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using LumoAuth;

var mcpUrl = Environment.GetEnvironmentVariable("MCP_URL") ?? "http://localhost:3000/mcp";
using var http = new HttpClient();

// One JSON-RPC request. The .NET SDK has no MCP client, so the agent speaks
// the stateless form of MCP over HTTP: one POST for each call.
async Task<HttpResponseMessage> Call(string? token, string method, object parameters)
{
    var body = JsonSerializer.Serialize(new { jsonrpc = "2.0", id = 1, method, @params = parameters });
    var request = new HttpRequestMessage(HttpMethod.Post, mcpUrl) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    request.Headers.Accept.ParseAdd("application/json, text/event-stream");
    if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    return await http.SendAsync(request);
}

// A server may answer with JSON or with a stream of events. In a stream, the
// answer is the data of the event.
async Task<string> ToolText(HttpResponseMessage response)
{
    var text = await response.Content.ReadAsStringAsync();
    var data = text.LastIndexOf("data: ", StringComparison.Ordinal);
    if (data >= 0) text = text[(data + "data: ".Length)..].Trim();
    var result = JsonDocument.Parse(text).RootElement.GetProperty("result");
    var value = result.GetProperty("content")[0].GetProperty("text").GetString();
    var refused = result.TryGetProperty("isError", out var isError) && isError.GetBoolean();
    return refused ? $"refused: {value}" : value!;
}

// 1. Without a token, the server answers 401 and says where its metadata is.
var answer = await Call(null, "tools/list", new { });
Console.WriteLine($"no token: {(int)answer.StatusCode} {string.Join(", ", answer.Headers.WwwAuthenticate)}");

// 2. The agent asks LumoAuth for a token for this server. The address is the
//    resource of the request, and it becomes the audience of the token.
//    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
using var agent = LumoAgent.FromEnvironment();
var token = await agent.McpTokenAsync(mcpUrl);
var claims = JsonDocument.Parse(Base64Url.DecodeFromChars(token.Split('.')[1])).RootElement;
Console.WriteLine($"token: audience {claims.GetProperty("aud")}");

// 3. The agent calls a tool with the token.
Console.WriteLine($"whoami: {await ToolText(await Call(token, "tools/call", new { name = "whoami", arguments = new { } }))}");

// 4. A refund needs a scope that the agent's capabilities do not cover.
Console.WriteLine($"refund: {await ToolText(await Call(token, "tools/call", new { name = "refund", arguments = new { invoiceId = "INV-1001" } }))}");
