package in.drugwatch.api;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;

/**
 * A stand-in for Google's two sign-in endpoints (ADR 0025), on a real local socket:
 *
 * <ul>
 *   <li>{@code /token} - the code exchange. Answers with whatever ID token the test set up, and
 *       remembers the form it was sent, so a test can check the secret and PKCE verifier went;
 *   <li>{@code /certs} - the public keys (JWKS) that ID tokens are checked against.
 * </ul>
 *
 * <p>Its ID tokens are signed with its own RSA key, exactly as Google signs with Google's, so
 * {@code GoogleSignIn} runs its real signature check - nothing about the verification is mocked.
 * The JDK's own HTTP server, like {@code RiskClientTokenTest}: no new test dependency.
 */
public final class FakeGoogle implements AutoCloseable {

    public static final String CLIENT_ID = "test-client.apps.googleusercontent.com";
    public static final String CLIENT_SECRET = "test-client-secret";

    private final RSAKey key;
    private final HttpServer server;
    private final AtomicReference<String> nextIdToken = new AtomicReference<>();
    private final AtomicInteger tokenStatus = new AtomicInteger(200);
    private final AtomicReference<String> lastForm = new AtomicReference<>();

    public FakeGoogle() {
        key = newKey("fake-google");
        try {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        server.createContext("/token", exchange -> {
            lastForm.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            if (tokenStatus.get() != 200) {
                respond(exchange, tokenStatus.get(), "{\"error\":\"invalid_grant\"}");
            } else {
                respond(exchange, 200, "{\"id_token\":\"%s\",\"token_type\":\"Bearer\"}".formatted(nextIdToken.get()));
            }
        });
        server.createContext("/certs", exchange -> respond(exchange, 200, new JWKSet(key.toPublicJWK()).toString()));
        server.start();
    }

    public String tokenUri() {
        return base() + "/token";
    }

    public String jwkSetUri() {
        return base() + "/certs";
    }

    /** The next code exchange answers with this ID token. */
    public void answerWith(String idToken) {
        tokenStatus.set(200);
        nextIdToken.set(idToken);
    }

    /** The next code exchange is refused, as Google refuses a used or expired code. */
    public void refuseTheCode() {
        tokenStatus.set(400);
    }

    /** The form body of the last code exchange (URL-encoded). */
    public String lastForm() {
        return lastForm.get();
    }

    /** An ID token as Google would issue it for this app, signed with this fake Google's key. */
    public String idToken(String subject, String email, String nonce) {
        return idToken(subject, email, nonce, claims -> {});
    }

    /** The same, with any claim changed - a wrong audience, issuer, expiry... */
    public String idToken(String subject, String email, String nonce, Consumer<JwtClaimsSet.Builder> change) {
        return signedBy(key, subject, email, nonce, change);
    }

    /** A token that looks right in every claim but was signed by somebody who is not Google. */
    public static String idTokenSignedByAStranger(String subject, String email, String nonce) {
        return signedBy(newKey("stranger"), subject, email, nonce, claims -> {});
    }

    private static String signedBy(
            RSAKey signer, String subject, String email, String nonce, Consumer<JwtClaimsSet.Builder> change) {
        Instant now = Instant.now();
        JwtClaimsSet.Builder claims = JwtClaimsSet.builder()
                .issuer("https://accounts.google.com")
                .audience(List.of(CLIENT_ID))
                .subject(subject)
                .issuedAt(now)
                .expiresAt(now.plusSeconds(300))
                .claim("email", email)
                .claim("email_verified", true)
                .claim("nonce", nonce);
        change.accept(claims);
        var encoder = new NimbusJwtEncoder(new ImmutableJWKSet<>(new JWKSet(signer)));
        var header = JwsHeader.with(SignatureAlgorithm.RS256)
                .keyId(signer.getKeyID())
                .build();
        return encoder.encode(JwtEncoderParameters.from(header, claims.build())).getTokenValue();
    }

    private static RSAKey newKey(String id) {
        try {
            return new RSAKeyGenerator(2048).keyID(id).generate();
        } catch (JOSEException e) {
            throw new IllegalStateException(e);
        }
    }

    private String base() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private static void respond(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
