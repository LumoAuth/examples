// Run a batch of permission checks, and wait each time that LumoAuth answers
// 429 Too Many Requests.
//
//   java -cp "java/lib/*" operations/rate-limits/java/Batch.java

import io.lumoauth.LumoAuth;
import io.lumoauth.errors.LumoAuthRateLimitException;
import io.lumoauth.model.CheckOptions;
import java.time.Duration;
import java.util.Optional;
import java.util.concurrent.ThreadLocalRandom;

public class Batch {
    public static void main(String[] args) throws InterruptedException {
        // Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID and LUMOAUTH_API_KEY.
        LumoAuth lumo = LumoAuth.fromEnvironment();

        int calls = Integer.parseInt(System.getenv().getOrDefault("CALLS", "20"));
        int maxAttempts = 5;

        int answered = 0;
        int waits = 0;
        for (int call = 1; call <= calls; call++) {
            for (int attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    // users.view is a built-in permission, so the batch needs no role.
                    lumo.permissions().check("users.view", CheckOptions.forUser(System.getenv("USER_ID")));
                    answered++;
                    break;
                } catch (LumoAuthRateLimitException error) {
                    // Any other error is not a reason to wait, so only this one is caught.
                    if (attempt == maxAttempts) {
                        System.out.printf("call %d: still 429 after %d attempts%n", call, maxAttempts);
                        break;
                    }
                    // retryAfter() is how long LumoAuth asks you to wait. Without
                    // it, wait 1, 2, 4, 8 seconds. The random part stops many
                    // clients from trying again at the same moment.
                    Optional<Duration> hint = error.retryAfter();
                    Duration wait = hint.orElse(Duration.ofSeconds(1L << (attempt - 1)))
                        .plusMillis(ThreadLocalRandom.current().nextLong(500));
                    waits++;
                    String told = hint.map(d -> "Retry-After " + d.toSeconds() + " s").orElse("no Retry-After");
                    System.out.printf("call %d: 429, %s, waiting %.1f s%n", call, told, wait.toMillis() / 1000.0);
                    Thread.sleep(wait);
                }
            }
        }

        System.out.printf("%d of %d calls answered, %d waits%n", answered, calls, waits);
        if (answered < calls) {
            System.exit(1);
        }
    }
}
