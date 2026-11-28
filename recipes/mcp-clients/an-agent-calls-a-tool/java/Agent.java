// An agent gets a token for one MCP server and calls its tools.
//
//   java -cp "java/lib/*" mcp-clients/an-agent-calls-a-tool/java/Agent.java
//
// Start an MCP server first, in another terminal.

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.lumoauth.LumoAgent;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Base64;
import java.util.Map;

public class Agent {
    static final String MCP_URL = System.getenv().getOrDefault("MCP_URL", "http://localhost:3000/mcp");
    static final ObjectMapper JSON = new ObjectMapper();
    static final HttpClient HTTP = HttpClient.newHttpClient();

    // One JSON-RPC request. The Java SDK has no MCP client, so the agent speaks
    // the stateless form of MCP over HTTP: one POST for each call.
    static HttpResponse<String> call(String token, String method, Object params) throws Exception {
        String body = JSON.writeValueAsString(Map.of("jsonrpc", "2.0", "id", 1, "method", method, "params", params));
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(MCP_URL))
                .header("Content-Type", "application/json")
                .header("Accept", "application/json, text/event-stream")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (token != null) request.header("Authorization", "Bearer " + token);
        return HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    // A server may answer with JSON or with a stream of events. In a stream,
    // the answer is the data of the event.
    static String toolText(HttpResponse<String> response) throws Exception {
        String text = response.body();
        int data = text.lastIndexOf("data: ");
        if (data >= 0) text = text.substring(data + "data: ".length()).trim();
        JsonNode result = JSON.readTree(text).path("result");
        String value = result.path("content").path(0).path("text").asText();
        return result.path("isError").asBoolean() ? "refused: " + value : value;
    }

    public static void main(String[] args) throws Exception {
        // 1. Without a token, the server answers 401 and says where its metadata is.
        HttpResponse<String> answer = call(null, "tools/list", Map.of());
        System.out.printf("no token: %d %s%n", answer.statusCode(),
                answer.headers().firstValue("WWW-Authenticate").orElse(""));

        // 2. The agent asks LumoAuth for a token for this server. The address is
        //    the resource of the request, and it becomes the audience of the token.
        //    Reads LUMOAUTH_URL, LUMOAUTH_ORG_ID, AGENT_CLIENT_ID and AGENT_CLIENT_SECRET.
        LumoAgent agent = LumoAgent.fromEnvironment();
        String token = agent.mcpToken(MCP_URL);
        JsonNode claims = JSON.readTree(Base64.getUrlDecoder().decode(token.split("\\.")[1]));
        System.out.printf("token: audience %s%n", claims.path("aud").asText());

        // 3. The agent calls a tool with the token.
        System.out.printf("whoami: %s%n", toolText(call(token, "tools/call", Map.of("name", "whoami", "arguments", Map.of()))));

        // 4. A refund needs a scope that the agent's capabilities do not cover.
        System.out.printf("refund: %s%n", toolText(call(token, "tools/call",
                Map.of("name", "refund", "arguments", Map.of("invoiceId", "INV-1001")))));
    }
}
