#:package LumoAuth@1.7.0
#:property PublishAot=false
// Before a wire transfer, the agent asks a person on their phone and waits.
//
//   dotnet run approvals/push-approval/csharp/Agent.cs

using LumoAuth;
using LumoAuth.Errors;
using LumoAuth.Models;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
using var agent = LumoAgent.FromEnvironment();
var approver = Environment.GetEnvironmentVariable("APPROVER_EMAIL")!;

Console.WriteLine($"asking {approver} on the phone");
string status;
try
{
    // The call waits until the person answers, for 90 seconds at most.
    // It throws for every answer that is not an approval.
    await agent.Approvals.RequireAsync(new ApprovalRequest
    {
        TaskId = "wire-INV-7741",
        Reason = "Wire 4,500 USD to Northwind Labs for INV-7741",
        Impact = ApprovalImpact.High,
        OnBehalfOf = approver,
        // The phone shows each entry as a row.
        Meta = new { amount = "4,500 USD", vendor = "Northwind Labs", invoice = "INV-7741" },
    });
    status = "approved";
}
catch (LumoAuthApprovalDeniedException e)
{
    status = e.Approval.Status!;
}
catch (LumoAuthApprovalTimeoutException e)
{
    // "pending" after the wait means that nobody answered in time.
    status = e.Approval.Status!;
}
catch (LumoAuthApprovalNotDeliveredException e)
{
    // The person has no phone with the LumoAuth app. Nothing waits for an answer.
    status = $"not delivered ({e.Reason})";
}
Console.WriteLine($"approval: {status}");

// Only "approved" lets the agent act. Every other answer stops it.
Console.WriteLine(status == "approved" ? "wire: sent" : "wire: not sent");
