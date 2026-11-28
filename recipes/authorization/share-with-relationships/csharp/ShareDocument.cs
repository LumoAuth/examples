#:package LumoAuth@1.7.0
#:property PublishAot=false
// Ask LumoAuth who is related to a document, and list everyone who can view it.
//
//   dotnet run authorization/share-with-relationships/csharp/ShareDocument.cs

using LumoAuth;

// Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
var lumo = LumoAuthClient.FromEnvironment();

var document = "document:q4-report";

foreach (var (subject, relation) in new[]
{
    ("user:maya", "editor"),  // Maya is the owner. An owner is also an editor.
    ("user:noah", "viewer"),  // Noah is an editor. An editor is also a viewer.
    ("user:noah", "owner"),
    ("user:priya", "viewer"), // Priya is a viewer of the folder of the document.
    ("user:priya", "editor"),
})
{
    var allowed = await lumo.Zanzibar.CheckAsync(document, relation, subject);
    Console.WriteLine($"{subject} {relation} of {document} -> {(allowed ? "allowed" : "denied")}");
}

// The answer of expand is a tree. AllSubjects() collects the subjects of its leaves.
var tree = await lumo.Zanzibar.ExpandAsync(document, "viewer");
Console.WriteLine($"can view {document}: {string.Join(", ", tree.AllSubjects())}");
