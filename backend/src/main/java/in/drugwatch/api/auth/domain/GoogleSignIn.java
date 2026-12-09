package in.drugwatch.api.auth.domain;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

/**
 * "Continue with Google", the API's half (ADR 0025).
 *
 * <p>The website sends the person to Google; Google sends them back to the website with a one-time
 * {@code code}. This class trades that code for Google's ID token - a JWT that Google signed and
 * that says who the person is - and checks it before anything trusts it:
 *
 * <ul>
 *   <li><b>signature</b>, against Google's published public keys (the JWKS), so nobody but Google
 *       could have written it;
 *   <li><b>issuer</b> is Google, and <b>audience</b> is this app's client id - a token Google made
 *       for some other website must not log anyone in here;
 *   <li><b>not expired</b>;
 *   <li><b>nonce</b> matches the random value the website put in this person's own sign-in link,
 *       so a token captured from somebody else's sign-in cannot be replayed into this one.
 * </ul>
 *
 * <p>The code exchange also sends the PKCE {@code code_verifier}: only the browser session that
 * started the sign-in knows it, so a code that leaked (from a log or a browser history) is useless
 * on its own. Every failure is the same {@link InvalidCredentialsException}: the person only needs
 * to know it did not work.
 *
 * <p>No new library: {@link NimbusJwtDecoder} comes with the resource-server starter this API
 * already uses to check its own tokens.
 */
@Component
public class GoogleSignIn {

    private static final Logger log = LoggerFactory.getLogger(GoogleSignIn.class);

    // Google issues ID tokens under either spelling (its OpenID discovery document says so).
    private static final Set<String> GOOGLE_ISSUERS = Set.of("https://accounts.google.com", "accounts.google.com");
    static final String FAILED = "Google sign-in did not work. Please try again.";

    private final GoogleProperties properties;
    private final RestClient tokenEndpoint;
    private final JwtDecoder idTokens;

    @Autowired // the one Spring uses; the other is for tests
    GoogleSignIn(GoogleProperties properties) {
        this(properties, NimbusJwtDecoder.withJwkSetUri(properties.jwkSetUri()).build());
    }

    /** With the decoder passed in, so a test can sign tokens with its own key. */
    GoogleSignIn(GoogleProperties properties, JwtDecoder decoder) {
        this.properties = properties;
        // Short timeouts: a person is waiting on this page, and Google answers in well under a
        // second. A hung connection should fail the sign-in, not hold it open.
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .version(HttpClient.Version.HTTP_1_1)
                .connectTimeout(Duration.ofSeconds(5))
                .build());
        factory.setReadTimeout(Duration.ofSeconds(5));
        this.tokenEndpoint = RestClient.builder()
                .baseUrl(properties.tokenUri())
                .requestFactory(factory)
                .build();
        if (decoder instanceof NimbusJwtDecoder nimbus) {
            nimbus.setJwtValidator(validator(properties.clientId()));
        }
        this.idTokens = decoder;
    }

    public boolean enabled() {
        return properties.enabled();
    }

    /** Who Google says this person is, once every check above has passed. */
    GoogleIdentity verify(String code, String codeVerifier, String nonce) {
        String idToken = exchange(code, codeVerifier);
        Jwt jwt;
        try {
            jwt = idTokens.decode(idToken);
        } catch (JwtException rejected) {
            log.warn("Google ID token refused: {}", rejected.getMessage());
            throw new InvalidCredentialsException(FAILED);
        }
        if (!nonce.equals(jwt.getClaimAsString("nonce"))) {
            log.warn("Google ID token refused: the nonce does not match this sign-in");
            throw new InvalidCredentialsException(FAILED);
        }
        String email = jwt.getClaimAsString("email");
        if (email == null || email.isBlank()) {
            throw new InvalidCredentialsException(FAILED);
        }
        return new GoogleIdentity(
                jwt.getSubject(), email, Boolean.TRUE.equals(jwt.getClaimAsBoolean("email_verified")));
    }

    private String exchange(String code, String codeVerifier) {
        MultiValueMap<String, String> form = new LinkedMultiValueMap<>();
        form.add("grant_type", "authorization_code");
        form.add("code", code);
        form.add("code_verifier", codeVerifier);
        form.add("client_id", properties.clientId());
        form.add("client_secret", properties.clientSecret());
        form.add("redirect_uri", properties.redirectUri());
        try {
            Map<?, ?> answer = tokenEndpoint
                    .post()
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(Map.class);
            Object idToken = answer == null ? null : answer.get("id_token");
            if (idToken instanceof String token && !token.isBlank()) {
                return token;
            }
            log.warn("Google's token endpoint answered without an ID token");
        } catch (RestClientException failed) {
            // A used, expired or mistyped code, a redirect_uri mismatch, or Google unreachable.
            // The message names the cause for the log; the person just sees "try again".
            log.warn("Google code exchange failed: {}", failed.getMessage());
        }
        throw new InvalidCredentialsException(FAILED);
    }

    private static OAuth2TokenValidator<Jwt> validator(String clientId) {
        OAuth2TokenValidator<Jwt> issuer = jwt -> GOOGLE_ISSUERS.contains(jwt.getClaimAsString("iss"))
                ? OAuth2TokenValidatorResult.success()
                : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "not issued by Google", null));
        OAuth2TokenValidator<Jwt> audience = jwt -> {
            List<String> aud = jwt.getAudience();
            return aud != null && aud.contains(clientId)
                    ? OAuth2TokenValidatorResult.success()
                    : OAuth2TokenValidatorResult.failure(
                            new OAuth2Error("invalid_token", "issued for a different app", null));
        };
        return new DelegatingOAuth2TokenValidator<>(new JwtTimestampValidator(), issuer, audience);
    }

    /** What the checked ID token says. {@code subject} is Google's permanent id for the person. */
    record GoogleIdentity(String subject, String email, boolean emailVerified) {}

    /** Google sign-in is not set up on this server (no client id or secret): a 503, not a 401. */
    public static class NotConfiguredException extends RuntimeException {
        NotConfiguredException() {
            super("Google sign-in is not available right now. Please log in with your email and password.");
        }
    }
}
