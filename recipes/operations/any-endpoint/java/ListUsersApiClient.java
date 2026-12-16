// List users page by page with the generated client, which the SDK sets up
// with your credentials. The hand-written SDK has no call for this list.
//
//   java -cp "java/lib/*" operations/any-endpoint/java/ListUsersApiClient.java
//
// The generated client is the library io.lumoauth:lumoauth-api-client.

import com.google.gson.GsonBuilder;
import io.lumoauth.LumoAuth;
import io.lumoauth.client.ApiClient;
import io.lumoauth.client.ApiException;
import io.lumoauth.client.JSON;
import io.lumoauth.client.api.AdminUsersApi;
import io.lumoauth.client.model.ListUsersResponse;
import io.lumoauth.client.model.User;
import java.time.OffsetDateTime;

public class ListUsersApiClient {
    public static void main(String[] args) throws ApiException {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
        LumoAuth lumo = LumoAuth.fromEnvironment();

        // The SDK gives the base URL and the header with the API key.
        LumoAuth.ApiClientConfig config = lumo.apiClientConfig();
        ApiClient client = new ApiClient();
        client.setBasePath(config.basePath());
        config.defaultHeaders().forEach(client::addDefaultHeader);

        // By default the generated client refuses an answer with a field that its
        // model does not have. LumoAuth adds fields over time, so ignore those.
        JSON.setGson(new GsonBuilder()
            .registerTypeAdapter(OffsetDateTime.class, new JSON.OffsetDateTimeTypeAdapter())
            .create());

        // One class for each group of endpoints.
        AdminUsersApi users = new AdminUsersApi(client);
        String search = System.getenv().getOrDefault("SEARCH", "@contractors.example.com");

        int total = 0;
        for (int page = 1; ; page++) {
            // The parameters have fixed places. null leaves a filter out: active,
            // blocked, deleted, emailVerified, mfaEnabled, role and group.
            ListUsersResponse answer = users.listUsers(
                System.getenv("LUMOAUTH_ORG_ID"), page, 2, search, null, null, null, null, null, null, null, "email", "ASC");
            System.out.printf("page %d of %d%n", page, answer.getPagination().getTotalPages());
            for (User user : answer.getData()) {
                System.out.printf("  %s (%s)%n", user.getEmail(), user.getName());
            }
            total += answer.getData().size();
            if (!answer.getPagination().getHasNextPage()) {
                break;
            }
        }

        System.out.printf("%d users%n", total);
    }
}
