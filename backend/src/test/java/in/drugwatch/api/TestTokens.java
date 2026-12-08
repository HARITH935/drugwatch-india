package in.drugwatch.api;

import in.drugwatch.api.auth.domain.AccessTokens;
import java.time.Instant;

/** Authorization headers for tests. The data is open (ADR 0024); the watchlist needs an account. */
final class TestTokens {

    private TestTokens() {}

    static String verifiedReader(AccessTokens tokens) {
        return "Bearer " + tokens.issue(9_999L, "reader@example.com", "USER", true, Instant.now());
    }

    static String unverifiedReader(AccessTokens tokens) {
        return "Bearer " + tokens.issue(9_998L, "unconfirmed@example.com", "USER", false, Instant.now());
    }
}
