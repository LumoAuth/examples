package com.example.signin;

import java.util.List;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.client.oidc.web.logout.OidcClientInitiatedLogoutSuccessHandler;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * A Spring Boot app with sign-in. The starter builds the client registration
 * and the security filter chain from application.yml, so this class holds
 * only the pages and the sign-out rule.
 *
 *   cd sign-in/spring-boot/java && mvn spring-boot:run
 */
@SpringBootApplication
@RestController
public class SignInApplication {

    public static void main(String[] args) {
        SpringApplication.run(SignInApplication.class, args);
    }

    /** A public page: it is in lumoauth.login.permit-all. */
    @GetMapping(value = "/", produces = "text/html")
    String home(@AuthenticationPrincipal OidcUser user) {
        if (user == null) {
            return "<p>Nobody is signed in.</p><a href=\"/oauth2/authorization/lumoauth\">Sign in</a>";
        }
        return "<p>Signed in as " + user.getEmail() + ".</p>"
            + "<p><a href=\"/dashboard\">Dashboard</a> · <a href=\"/api/me\">Profile as JSON</a>"
            + " · <a href=\"/logout\">Sign out</a></p>";
    }

    /** A protected page: the filter chain sends a signed-out browser to sign-in. */
    @GetMapping(value = "/dashboard", produces = "text/html")
    String dashboard(@AuthenticationPrincipal OidcUser user) {
        return "<h1>Dashboard</h1><p>User ID: " + user.getSubject() + "</p><a href=\"/\">Home</a>";
    }

    /** A protected API route: it accepts the session of a browser, or a bearer token. */
    @GetMapping("/api/me")
    Me me(Authentication authentication) {
        List<String> authorities = authentication.getAuthorities().stream().map(GrantedAuthority::getAuthority).sorted().toList();
        return new Me(authentication.getName(), authorities);
    }

    record Me(String sub, List<String> authorities) {}

    /**
     * Sign-out: after Spring Security ends the session of the app, this
     * handler sends the browser to the logout endpoint of LumoAuth, which
     * ends its session too and returns to the home page.
     */
    @Bean
    Customizer<HttpSecurity> signOutAtLumoAuth(ClientRegistrationRepository registrations) {
        OidcClientInitiatedLogoutSuccessHandler handler = new OidcClientInitiatedLogoutSuccessHandler(registrations);
        handler.setPostLogoutRedirectUri("{baseUrl}/");
        return http -> http.logout(logout -> logout.logoutSuccessHandler(handler));
    }
}
