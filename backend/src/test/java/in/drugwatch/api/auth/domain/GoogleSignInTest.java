package in.drugwatch.api.auth.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import in.drugwatch.api.FakeGoogle;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

/**
 * Every check {@link GoogleSignIn} makes on Google's ID token, one refusal per test (ADR 0025).
 *
 * <p>Worth pinning one by one: a check that quietly stops working looks exactly like a sign-in
 * that works. Each refusal here is a way somebody could otherwise log in as somebody else.
 */
class GoogleSignInTest {

    private static final String NONCE = "nonce-of-this-sign-in-123";
    private static final String VERIFIER = "v".repeat(43);

    private final FakeGoogle google = new FakeGoogle();
    private final GoogleSignIn signIn = new GoogleSignIn(new GoogleProperties(
            FakeGoogle.CLIENT_ID,
            FakeGoogle.CLIENT_SECRET,
            "https://site.example/api/auth/google/callback",
            google.tokenUri(),
            google.jwkSetUri()));

    @AfterEach
    void stop() {
        google.close();
    }

    @Test
    void a_good_token_says_who_the_person_is() {
        google.answerWith(google.idToken("google-123", "Person@Example.com", NONCE));

        var identity = signIn.verify("the-code", VERIFIER, NONCE);

        assertThat(identity.subject()).isEqualTo("google-123");
        assertThat(identity.email()).isEqualTo("Person@Example.com");
        assertThat(identity.emailVerified()).isTrue();
    }

    @Test
    void the_exchange_sends_the_secret_the_pkce_verifier_and_the_registered_return_address() {
        google.answerWith(google.idToken("google-123", "p@example.com", NONCE));

        signIn.verify("the-code", VERIFIER, NONCE);

        assertThat(google.lastForm())
                .contains("grant_type=authorization_code")
                .contains("code=the-code")
                .contains("code_verifier=" + VERIFIER)
                .contains("client_secret=" + FakeGoogle.CLIENT_SECRET)
                .contains("redirect_uri=https%3A%2F%2Fsite.example%2Fapi%2Fauth%2Fgoogle%2Fcallback");
    }

    @Test
    void a_token_signed_by_anyone_but_google_is_refused() {
        google.answerWith(FakeGoogle.idTokenSignedByAStranger("google-123", "p@example.com", NONCE));
        assertRefused();
    }

    @Test
    void a_token_google_made_for_another_website_is_refused() {
        google.answerWith(google.idToken(
                "google-123", "p@example.com", NONCE, claims -> claims.audience(List.of("another-app"))));
        assertRefused();
    }

    @Test
    void a_token_not_issued_by_google_is_refused() {
        google.answerWith(
                google.idToken("google-123", "p@example.com", NONCE, claims -> claims.issuer("https://evil.example")));
        assertRefused();
    }

    @Test
    void an_expired_token_is_refused() {
        Instant past = Instant.now().minusSeconds(3600);
        google.answerWith(google.idToken(
                "google-123",
                "p@example.com",
                NONCE,
                claims -> claims.issuedAt(past.minusSeconds(300)).expiresAt(past)));
        assertRefused();
    }

    @Test
    void a_token_from_somebody_elses_sign_in_is_refused() {
        // A different nonce: this token was made for another sign-in, and is being replayed.
        google.answerWith(google.idToken("google-123", "p@example.com", "a-different-nonce-456"));
        assertRefused();
    }

    @Test
    void a_code_google_refuses_is_refused_here_too() {
        google.refuseTheCode();
        assertRefused();
    }

    @Test
    void an_email_google_has_not_confirmed_is_reported_as_such() {
        // Not refused HERE: AuthService decides what an unconfirmed email means.
        google.answerWith(
                google.idToken("google-123", "p@example.com", NONCE, claims -> claims.claim("email_verified", false)));

        assertThat(signIn.verify("the-code", VERIFIER, NONCE).emailVerified()).isFalse();
    }

    private void assertRefused() {
        assertThatThrownBy(() -> signIn.verify("the-code", VERIFIER, NONCE))
                .isInstanceOf(InvalidCredentialsException.class)
                .hasMessage(GoogleSignIn.FAILED);
    }
}
