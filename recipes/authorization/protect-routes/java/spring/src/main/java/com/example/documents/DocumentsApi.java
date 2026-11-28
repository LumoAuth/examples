// An API in Spring Boot with three routes: one for everybody, one for a valid
// access token, and one that needs the permission documents.edit.
//
//   cd authorization/protect-routes/java/spring && mvn spring-boot:run
package com.example.documents;

import io.lumoauth.spring.RequirePermission;
import java.util.Map;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.core.OAuth2AuthenticatedPrincipal;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RestController;

@SpringBootApplication
@RestController
public class DocumentsApi {

    public static void main(String[] args) {
        SpringApplication.run(DocumentsApi.class, args);
    }

    // The starter supplies the token check: it asks LumoAuth who the bearer
    // token belongs to. A missing or refused token gets 401.
    @Bean
    SecurityFilterChain api(HttpSecurity http) throws Exception {
        return http
                .authorizeHttpRequests(a -> a.requestMatchers("/public").permitAll().anyRequest().authenticated())
                .oauth2ResourceServer(o -> o.opaqueToken(Customizer.withDefaults()))
                // A stateless API with bearer tokens: no session and no CSRF cookie.
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(c -> c.disable())
                .build();
    }

    @GetMapping("/public")
    Map<String, Object> publicRoute() {
        return Map.of("message", "Hello, everybody.");
    }

    @GetMapping("/me")
    Map<String, Object> me(@AuthenticationPrincipal OAuth2AuthenticatedPrincipal principal) {
        return Map.of("sub", principal.getName());
    }

    // The check runs with the token of the caller, before the method. A
    // missing permission gives 403.
    @RequirePermission("documents.edit")
    @PutMapping("/documents/{id}")
    Map<String, Object> edit(@PathVariable String id) {
        return Map.of("document", id, "saved", true);
    }
}
