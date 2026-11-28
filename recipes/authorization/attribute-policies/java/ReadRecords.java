// Set attributes on a person and on three records, then ask LumoAuth which
// records the person may read.
//
//   java -cp "java/lib/*" authorization/attribute-policies/java/ReadRecords.java

import io.lumoauth.LumoAuth;
import io.lumoauth.model.AbacCheck;
import io.lumoauth.model.AbacDecision;
import java.util.ArrayList;
import java.util.List;

public class ReadRecords {
    public static void main(String[] args) {
        // These calls take the access token of a signed-in person, not an API key.
        LumoAuth lumo = LumoAuth.builder().accessToken(System.getenv("USER_ACCESS_TOKEN")).build();

        String department = System.getenv().getOrDefault("DEPARTMENT", "cardiology");

        // The policies read stored values. An administrator sets them.
        String userId = (String) lumo.abac().myAttributes().get("user_id");
        lumo.abac().setUserAttribute(userId, "department", department);
        lumo.abac().setResourceAttribute("record", "rec-1001", "record_department", "cardiology");
        lumo.abac().setResourceAttribute("record", "rec-2001", "record_department", "oncology");
        lumo.abac().setResourceAttribute("record", "rec-1002", "record_department", "cardiology");
        lumo.abac().setResourceAttribute("record", "rec-1002", "legal_hold", true);
        System.out.printf("department of the caller: %s%n", department);

        List<AbacCheck> checks = List.of(
            AbacCheck.of("record", "read", "rec-1001"),
            AbacCheck.of("record", "read", "rec-2001"),
            AbacCheck.of("record", "read", "rec-1002"));

        // The request names the resource and the action. The answer is about the caller.
        for (AbacCheck check : checks) {
            AbacDecision decision = lumo.abac().check(check);
            System.out.printf("read %s -> %s (%s)%n", check.resourceId(), decision.allowed() ? "allowed" : "denied", decision.reason());
        }

        // One request for the three records. The answers come in the order of the questions.
        List<AbacDecision> decisions = lumo.abac().checkBulk(checks);
        List<String> answers = new ArrayList<>();
        for (int i = 0; i < checks.size(); i++) {
            answers.add(checks.get(i).resourceId() + " " + (decisions.get(i).allowed() ? "allowed" : "denied"));
        }
        System.out.printf("bulk: %s%n", String.join(", ", answers));
    }
}
