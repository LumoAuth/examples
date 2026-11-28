// List users page by page with the request method of the SDK, which sends
// your credentials. The SDK has no method of its own for this list.
//
//   java -cp "java/lib/*" operations/any-endpoint/java/ListUsers.java

import io.lumoauth.LumoAuth;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;

public class ListUsers {
    // The parts of the answer that the program reads. The SDK leaves out the
    // fields that a record does not name.
    record User(String email, String name) {}

    record Pagination(int totalPages, boolean hasNextPage) {}

    record UsersPage(List<User> data, Pagination pagination) {}

    public static void main(String[] args) {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
        LumoAuth lumo = LumoAuth.fromEnvironment();

        String search = System.getenv().getOrDefault("SEARCH", "@contractors.example.com");

        int total = 0;
        for (int page = 1; ; page++) {
            // orgPath() adds the /orgs/{orgId}/api/v1 part of the path. An
            // error status becomes one of the typed exceptions of the SDK.
            String path = lumo.orgPath("/admin/users")
                + "?search=" + URLEncoder.encode(search, StandardCharsets.UTF_8)
                + "&sortBy=email&sortDir=ASC&page=" + page + "&limit=2";
            UsersPage answer = lumo.request("GET", path, null, UsersPage.class);
            System.out.printf("page %d of %d%n", page, answer.pagination().totalPages());
            for (User user : answer.data()) {
                System.out.printf("  %s (%s)%n", user.email(), user.name());
            }
            total += answer.data().size();
            if (!answer.pagination().hasNextPage()) {
                break;
            }
        }

        System.out.printf("%d users%n", total);
    }
}
