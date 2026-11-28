// Ask LumoAuth whether a person holds a permission.
//
//   java -cp "java/lib/*" authorization/check-a-permission/java/CheckPermission.java

import io.lumoauth.LumoAuth;
import io.lumoauth.model.CheckOptions;

public class CheckPermission {
    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
        LumoAuth lumo = LumoAuth.fromEnvironment();

        String permission = System.getenv().getOrDefault("PERMISSION", "documents.edit");

        for (String who : new String[] {"EDITOR", "READER"}) {
            // The key asks about another person, so it names that person as the subject.
            boolean allowed = lumo.permissions().check(permission, CheckOptions.forUser(System.getenv(who + "_USER_ID")));
            System.out.printf("%s: %s -> %s%n", who.toLowerCase(), permission, allowed ? "allowed" : "denied");
        }
    }
}
