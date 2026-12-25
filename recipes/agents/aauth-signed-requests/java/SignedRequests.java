// An agent gets an AAuth token for one API and signs a request with its own
// key. The API, which AAuth calls the resource, verifies the token and the
// signature. One program plays both parts, so that you can read the whole
// exchange in one file.
//
//   java -cp "java/lib/*" agents/aauth-signed-requests/java/SignedRequests.java
import com.fasterxml.jackson.databind.ObjectMapper;
import io.lumoauth.aauth.AAuthClaims;
import io.lumoauth.aauth.AAuthClient;
import io.lumoauth.aauth.AAuthKeys;
import io.lumoauth.aauth.AAuthSigner;
import io.lumoauth.aauth.AAuthTokenResponse;
import io.lumoauth.aauth.AAuthVerifier;
import io.lumoauth.aauth.IncomingRequest;
import io.lumoauth.aauth.SignOptions;
import io.lumoauth.aauth.VerifyOptions;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.Signature;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

public class SignedRequests {
    static final String AGENT = env("AAUTH_AGENT", "https://supplier-lookup.example.com");
    static final String RESOURCE = env("AAUTH_RESOURCE", "https://suppliers.example.com");
    static final String KEY_ID = "key-1";
    static final ObjectMapper JSON = new ObjectMapper();

    public static void main(String[] args) throws Exception {
        // Reads LUMOAUTH_URL and LUMOAUTH_ORG_ID.
        AAuthClient agent = AAuthClient.builder()
                .agentIdentifier(AGENT)
                .privateKeyPem(System.getenv("LUMOAUTH_AGENT_PRIVATE_KEY"))
                .kid(KEY_ID)
                .build();

        // 3. The agent sends both tokens to LumoAuth in a signed request, and
        //    receives an auth token for this resource. The token carries its key.
        //    The scope of the auth token comes from the resource token.
        AAuthTokenResponse authorization = agent.requestAuthToken(
                resourceToken(agent.issuer(), AGENT, agent.publicJwkThumbprint()),
                "suppliers:read",
                agentToken(agent));
        if (authorization.authorizationRequired()) {
            throw new IllegalStateException("A person must approve first. See \"Before you start\".");
        }
        System.out.println("auth token: " + authorization.tokenType() + ", valid for " + authorization.expiresIn() + " seconds");

        // 4. The agent signs one request: the method, the address, the digest
        //    of the body and the Authorization header.
        String url = RESOURCE + "/v1/suppliers/search";
        byte[] body = "{\"name\":\"Northwind Labs\"}".getBytes(StandardCharsets.UTF_8);
        String bearer = "Bearer " + authorization.authToken();
        Map<String, String> headers = new HashMap<>(agent.signRequest("POST", url, SignOptions.body(body).authorization(bearer)));
        headers.put("Authorization", bearer);
        var covered = Pattern.compile("\\(([^)]*)\\)").matcher(headers.get("Signature-Input"));
        covered.find();
        System.out.println("signed: " + covered.group(1).replace("\"", ""));

        System.out.println("request as signed: " + verifyRequest(agent.issuer(), "POST", url, headers, body));

        // 6. Somebody changes the body on the way. The signature still covers
        //    the old digest, so the resource refuses the request.
        byte[] changed = new String(body, StandardCharsets.UTF_8).replace("Northwind Labs", "Northwind Labz").getBytes(StandardCharsets.UTF_8);
        System.out.println("request after a change: " + verifyRequest(agent.issuer(), "POST", url, headers, changed));
    }

    // ----- The agent -----

    // 1. The agent token says which key signs the requests of the agent. The
    //    agent signs this JWT itself, with a key of its registered key set.
    static String agentToken(AAuthClient agent) throws Exception {
        long now = System.currentTimeMillis() / 1000;
        Map<String, Object> header = Map.of("typ", "agent+jwt", "alg", "EdDSA", "kid", KEY_ID);
        Map<String, Object> claims = Map.of(
                "iss", AGENT,
                "sub", AGENT + "/session/main",
                "aud", agent.issuer(),
                "iat", now,
                "exp", now + 300,
                "jti", UUID.randomUUID().toString(),
                "cnf", Map.of("jwk", agent.publicJwk().toMap()));
        String input = segment(header) + "." + segment(claims);
        Signature signer = Signature.getInstance("Ed25519");
        signer.initSign(AAuthKeys.loadPrivateKey(System.getenv("LUMOAUTH_AGENT_PRIVATE_KEY")));
        signer.update(input.getBytes(StandardCharsets.US_ASCII));
        return input + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(signer.sign());
    }

    // ----- The resource -----

    // 2. The resource asks LumoAuth for a resource token. The token names the
    //    agent, the key of the agent and the scope that the resource allows.
    //    The resource signs this request with its own key.
    static String resourceToken(String issuer, String agentIdentifier, String agentKeyThumbprint) throws Exception {
        String url = issuer + "/aauth/resource/token";
        byte[] body = JSON.writeValueAsBytes(Map.of(
                "resource", RESOURCE,
                "agent", agentIdentifier,
                "agent_jkt", agentKeyThumbprint,
                "scope", "suppliers:read"));
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url)).POST(HttpRequest.BodyPublishers.ofByteArray(body));
        AAuthSigner.signRequest(System.getenv("RESOURCE_PRIVATE_KEY"), "POST", url, SignOptions.body(body)).forEach(request::header);
        HttpResponse<String> answer = HttpClient.newHttpClient().send(request.build(), HttpResponse.BodyHandlers.ofString());
        if (answer.statusCode() != 200) {
            throw new IllegalStateException("The resource token was refused: " + answer.statusCode() + " " + answer.body());
        }
        return JSON.readTree(answer.body()).get("resource_token").asText();
    }

    // 5. The resource verifies a request. It checks the auth token, the
    //    digest of the body, and that the key of the token signed this request.
    static String verifyRequest(String issuer, String method, String url, Map<String, String> headers, byte[] body) {
        AAuthClaims claims;
        try {
            String token = headers.get("Authorization").substring("Bearer ".length());
            claims = AAuthVerifier.verifyAuthToken(token, VerifyOptions.of(issuer, RESOURCE));
        } catch (RuntimeException error) {
            return "refused: " + error.getMessage();
        }

        if (!headers.get("Content-Digest").equals(AAuthSigner.contentDigestSha256(body))) {
            return "refused: the body does not match its digest";
        }

        // The signature must cover the parts that matter, and it must be recent.
        var input = Pattern.compile("^sig1=\\(([^)]*)\\);created=(\\d+);nonce=\"[^\"]+\"$").matcher(headers.get("Signature-Input"));
        if (!input.matches()) {
            return "refused: the signature input has an unknown form";
        }
        List<String> components = List.of(input.group(1).replace("\"", "").split(" "));
        for (String name : List.of("@method", "@authority", "@path", "content-digest", "authorization")) {
            if (!components.contains(name)) {
                return "refused: the signature does not cover " + name;
            }
        }
        if (Math.abs(System.currentTimeMillis() / 1000 - Long.parseLong(input.group(2))) > 60) {
            return "refused: the signature is too old";
        }

        // The SDK rebuilds the text that the agent signed, from the request as
        // it arrived, and checks it with the key of the token.
        try {
            claims.verifyProofOfPossession(new IncomingRequest(method, URI.create(url), headers, body));
        } catch (RuntimeException error) {
            return "refused: the signature does not fit the key of the token";
        }

        return "accepted, agent " + claims.agent() + ", scope " + claims.scope();
    }

    static String segment(Map<String, Object> value) throws Exception {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(JSON.writeValueAsBytes(value));
    }

    static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
