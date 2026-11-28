// Ask LumoAuth who is related to a document, and list everyone who can view it.
//
//   java -cp "java/lib/*" authorization/share-with-relationships/java/ShareDocument.java

import io.lumoauth.LumoAuth;
import io.lumoauth.model.ZanzibarUsersetNode;

public class ShareDocument {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
        LumoAuth lumo = LumoAuth.fromEnvironment();

        String document = "document:q4-report";

        String[][] questions = {
            {"user:maya", "editor"},  // Maya is the owner. An owner is also an editor.
            {"user:noah", "viewer"},  // Noah is an editor. An editor is also a viewer.
            {"user:noah", "owner"},
            {"user:priya", "viewer"}, // Priya is a viewer of the folder of the document.
            {"user:priya", "editor"},
        };
        for (String[] question : questions) {
            String subject = question[0];
            String relation = question[1];
            boolean allowed = lumo.zanzibar().check(document, relation, subject);
            System.out.printf("%s %s of %s -> %s%n", subject, relation, document, allowed ? "allowed" : "denied");
        }

        // The answer of expand is a tree. allSubjects() collects the subjects of its leaves.
        ZanzibarUsersetNode tree = lumo.zanzibar().expand(document, "viewer");
        System.out.printf("can view %s: %s%n", document, String.join(", ", tree.allSubjects()));
    }
}
