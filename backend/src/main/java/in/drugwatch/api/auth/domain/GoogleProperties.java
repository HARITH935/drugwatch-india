package in.drugwatch.api.auth.domain;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * The Google OAuth client this API signs people in with (ADR 0025).
 *
 * <p>{@code clientId} is public (it is in every Google sign-in link); {@code clientSecret} is not,
 * and lives only here, on the API - never on the website. {@code redirectUri} must be exactly the
 * address the website sent the person back to, or Google refuses the code. The two Google URLs
 * are settings only so a test can point them at a fake Google.
 */
@ConfigurationProperties(prefix = "drugwatch.google")
public record GoogleProperties(
        String clientId, String clientSecret, String redirectUri, String tokenUri, String jwkSetUri) {

    /** Google sign-in is switched off until both halves of the client are configured. */
    public boolean enabled() {
        return clientId != null && !clientId.isBlank() && clientSecret != null && !clientSecret.isBlank();
    }
}
