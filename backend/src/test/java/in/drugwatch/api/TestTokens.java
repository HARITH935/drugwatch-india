package in.drugwatch.api;

import in.drugwatch.api.auth.domain.AccessTokens;
import java.time.Instant;

/** Authorization headers for tests: reading the CDSCO data needs a confirmed email (ADR 0022). */
final class TestTokens {

    private TestTokens() {}

    static String verifiedReader(AccessTokens tokens) {
        return "Bearer " + tokens.issue(9_999L, "reader@example.com", "USER", true, Instant.now());
    }

    static String unverifiedReader(AccessTokens tokens) {
        return "Bearer " + tokens.issue(9_998L, "unconfirmed@example.com", "USER", false, Instant.now());
    }
}
