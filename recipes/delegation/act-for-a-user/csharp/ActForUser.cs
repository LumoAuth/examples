#:package LumoAuth@1.7.0
#:property PublishAot=false
// An agent exchanges the token of a person for a token in which it acts for
// that person.
//
//   dotnet run delegation/act-for-a-user/csharp/ActForUser.cs

using LumoAuth;
using LumoAuth.Resources;

var calendarApi = Environment.GetEnvironmentVariable("CALENDAR_API_URL") ?? "https://calendar.example.com";

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
using var agent = LumoAgent.FromEnvironment();

// The token that your app received when the person signed in and allowed calendar:read.
var userToken = Environment.GetEnvironmentVariable("USER_ACCESS_TOKEN")!;

// The person is the subject, the agent is the actor. The scope can only
// shrink, and the resource names the API that will receive the token.
var answer = await agent.Client.Delegation.ExchangeForResourceAsync(
    userToken, await agent.GetAccessTokenAsync(), calendarApi, ["calendar:read"]);
var token = answer.AccessToken;

// What the calendar API reads after it has verified the token.
Console.WriteLine($"subject: {DelegationResource.TokenSubject(token)} (the person)");
Console.WriteLine($"actor: {DelegationResource.ParseActorChain(token)[0]} (the agent)");
