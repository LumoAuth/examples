package com.example.starter;

import io.lumoauth.errors.LumoAuthException;
import io.lumoauth.spring.RequirePermission;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.http.ResponseEntity;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.client.oidc.web.logout.OidcClientInitiatedLogoutSuccessHandler;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.util.HtmlUtils;

/**
 * A Spring Boot starter with LumoAuth. The starter builds the client registration,
 * security filter chain, bearer-token introspector, and health indicator from
 * application.yml, so no custom SecurityFilterChain class is needed.
 */
@SpringBootApplication
@RestController
public class StarterApplication {

    private static final Logger log = LoggerFactory.getLogger(StarterApplication.class);

    public static void main(String[] args) {
        SpringApplication.run(StarterApplication.class, args);
    }

    /** Public home page: listed in lumoauth.login.permit-all. */
    @GetMapping(value = "/", produces = "text/html")
    public String home(@AuthenticationPrincipal OidcUser user) {
        if (user == null) {
            return "<p>Nobody is signed in.</p><a href=\"/oauth2/authorization/lumoauth\">Sign in</a>";
        }
        String label = HtmlUtils.htmlEscape(user.getEmail() != null ? user.getEmail() : user.getSubject());
        return "<p>Signed in as " + label + ".</p>"
            + "<p><a href=\"/dashboard\">Dashboard</a> · <a href=\"/api/me\">Profile as JSON</a>"
            + " · <a href=\"/actuator/health/lumoauth\">Health</a>"
            + " · <a href=\"/logout\">Sign out</a></p>";
    }

    /** Protected page: the default filter chain redirects signed-out browsers to sign-in. */
    @GetMapping(value = "/dashboard", produces = "text/html")
    public String dashboard(@AuthenticationPrincipal OidcUser user) {
        String sub = HtmlUtils.htmlEscape(user.getSubject());
        return "<h1>Dashboard</h1><p>User ID: " + sub + "</p><a href=\"/\">Home</a>";
    }

    /** Protected API route: accepts either a browser session or a LumoAuth bearer token. */
    @GetMapping("/api/me")
    public Me me(Authentication authentication) {
        List<String> authorities = authentication.getAuthorities().stream()
            .map(GrantedAuthority::getAuthority)
            .sorted()
            .toList();
        return new Me(authentication.getName(), authorities);
    }

    /**
     * Guarded API route: @RequirePermission checks documents.edit against LumoAuth
     * before the method runs and returns 403 when the caller lacks the permission.
     */
    @RequirePermission("documents.edit")
    @PutMapping("/api/documents/{id}")
    public DocumentResult editDocument(@PathVariable String id) {
        return new DocumentResult(id, true);
    }

    /**
     * LumoAuth could not answer the permission check, for example because the token names
     * another API or because a browser session needs LUMOAUTH_API_KEY. The change is refused.
     */
    @ExceptionHandler(LumoAuthException.class)
    public ResponseEntity<Map<String, String>> permissionCheckFailed(LumoAuthException e) {
        log.warn("The permission check failed: {}", e.getMessage());
        return ResponseEntity.status(403).body(Map.of("error", "permission_check_failed"));
    }

    public record Me(String sub, List<String> authorities) {}

    public record DocumentResult(String document, boolean saved) {}

    /**
     * Sign-out handler: after Spring Security clears the local session, redirects
     * the browser to LumoAuth's end-session endpoint and returns to the home page.
     */
    @Bean
    Customizer<HttpSecurity> signOutAtLumoAuth(ClientRegistrationRepository registrations) {
        OidcClientInitiatedLogoutSuccessHandler handler = new OidcClientInitiatedLogoutSuccessHandler(registrations);
        handler.setPostLogoutRedirectUri("{baseUrl}/");
        return http -> http.logout(logout -> logout.logoutSuccessHandler(handler));
    }
}
