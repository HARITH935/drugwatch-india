package in.drugwatch.api.auth.domain;

import java.net.URI;
import java.net.URISyntaxException;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The Google OAuth client this API signs people in with (ADR 0025).
 *
 * <p>{@code clientId} is public (it is in every Google sign-in link); {@code clientSecret} is not,
 * and lives only here, on the API - never on the website. {@code redirectUri} must be exactly the
 * address the website sent the person back to, or Google refuses the code. The two Google URLs
 * are settings only so a test can point them at a fake Google.
 *
 * <p>Checked once, at startup (audit fix T3): with Google switched on, a missing or malformed
 * {@code redirectUri} stops the API from starting, with a message naming the variable. Before,
 * a missing one quietly became a localhost address, and every visitor saw only "Google sign-in
 * did not work". A failed deploy never goes live, so the previous version keeps serving meanwhile.
 */
@ConfigurationProperties(prefix = "drugwatch.google")
public record GoogleProperties(
        String clientId, String clientSecret, String redirectUri, String tokenUri, String jwkSetUri) {

    /** The website's Route Handler (frontend/src/lib/google-oauth.ts, CALLBACK_PATH). */
    static final String CALLBACK_PATH = "/api/auth/google/callback";

    public GoogleProperties {
        // Only when switched on: an id without a secret is a normal "off" state (the shared local
        // .env gives the website its public id while the API has no secret, and answers 503).
        if (isSet(clientId) && isSet(clientSecret)) {
            checkRedirectUri(redirectUri);
        }
    }

    /** Google sign-in is switched off until both halves of the client are configured. */
    public boolean enabled() {
        return isSet(clientId) && isSet(clientSecret);
    }

    private static boolean isSet(String value) {
        return value != null && !value.isBlank();
    }

    /**
     * The website's own address plus {@link #CALLBACK_PATH}, and nothing else: https, or http only
     * for localhost (Google allows plain http there alone); no trailing slash, query or spaces -
     * Google compares it character for character with the one registered in Google Cloud.
     */
    private static void checkRedirectUri(String value) {
        String problem = "GOOGLE_REDIRECT_URI must be the website's address followed by "
                + CALLBACK_PATH
                + ", exactly as registered in Google Cloud (https, or http only for localhost). Got: ";
        if (!isSet(value)) {
            throw new IllegalStateException(problem + "nothing");
        }
        URI uri;
        try {
            uri = new URI(value); // a space anywhere, even at the end, fails here
        } catch (URISyntaxException notAnAddress) {
            throw new IllegalStateException(problem + "'" + value + "'", notAnAddress);
        }
        String host = uri.getHost();
        boolean local = "localhost".equals(host) || "127.0.0.1".equals(host);
        boolean secure = "https".equals(uri.getScheme()) || ("http".equals(uri.getScheme()) && local);
        if (host == null
                || !secure
                || !CALLBACK_PATH.equals(uri.getPath())
                || uri.getQuery() != null
                || uri.getFragment() != null) {
            throw new IllegalStateException(problem + "'" + value + "'");
        }
    }
}
