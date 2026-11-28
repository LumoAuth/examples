#:package LumoAuth@1.7.0
#:property PublishAot=false
// Run a batch of permission checks, and wait each time that LumoAuth answers
// 429 Too Many Requests.
//
//   dotnet run operations/rate-limits/csharp/Batch.cs

using LumoAuth;
using LumoAuth.Errors;
using LumoAuth.Models;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
var lumo = LumoAuthClient.FromEnvironment();

var calls = int.Parse(Environment.GetEnvironmentVariable("CALLS") ?? "20");
const int maxAttempts = 5;

var answered = 0;
var waits = 0;
for (var call = 1; call <= calls; call++)
{
    for (var attempt = 1; attempt <= maxAttempts; attempt++)
    {
        try
        {
            // users.view is a built-in permission, so the batch needs no role.
            await lumo.Permissions.CheckAsync("users.view", CheckOptions.ForUser(Environment.GetEnvironmentVariable("USER_ID")!));
            answered++;
            break;
        }
        catch (LumoAuthRateLimitException error)
        {
            // Any other error is not a reason to wait, so only this one is caught.
            if (attempt == maxAttempts)
            {
                Console.WriteLine($"call {call}: still 429 after {maxAttempts} attempts");
                break;
            }
            // RetryAfter is how long LumoAuth asks you to wait. Without it,
            // wait 1, 2, 4, 8 seconds. The random part stops many clients from
            // trying again at the same moment.
            var hint = error.RetryAfter;
            var wait = (hint ?? TimeSpan.FromSeconds(1 << (attempt - 1))) + TimeSpan.FromMilliseconds(Random.Shared.Next(500));
            waits++;
            var told = hint is null ? "no Retry-After" : $"Retry-After {hint.Value.TotalSeconds:0.#} s";
            Console.WriteLine($"call {call}: 429, {told}, waiting {wait.TotalSeconds:0.0} s");
            await Task.Delay(wait);
        }
    }
}

Console.WriteLine($"{answered} of {calls} calls answered, {waits} waits");
return answered < calls ? 1 : 0;
