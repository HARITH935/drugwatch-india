package in.drugwatch.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.client.RestTestClient;

/**
 * "Continue with Google" over real HTTP, against a fake Google that signs real ID tokens (ADR
 * 0025). The checks on the token itself are in GoogleSignInTest; these are the account rules:
 * which account a Google sign-in lands in, and what happens to an existing password.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import(TestDatabase.class)
@Sql(statements = "DELETE FROM app.users", executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
class GoogleAuthHttpTest {

    private static final FakeGoogle google = new FakeGoogle();
    private static final String NONCE = "nonce-of-this-sign-in-123";
    private static final String PASSWORD = "a-long-enough-password";

    @DynamicPropertySource
    static void useTheFakeGoogle(DynamicPropertyRegistry registry) {
        registry.add("drugwatch.google.client-id", () -> FakeGoogle.CLIENT_ID);
        registry.add("drugwatch.google.client-secret", () -> FakeGoogle.CLIENT_SECRET);
        registry.add("drugwatch.google.redirect-uri", () -> "http://localhost:3100/api/auth/google/callback");
        registry.add("drugwatch.google.token-uri", google::tokenUri);
        registry.add("drugwatch.google.jwk-set-uri", google::jwkSetUri);
    }

    @AfterAll
    static void stopGoogle() {
        google.close();
    }

    @Autowired
    RestTestClient client;

    @Autowired
    JdbcTemplate jdbc;

    @MockitoBean
    JavaMailSender mail;

    @Test
    void a_new_person_gets_a_confirmed_account_with_no_password() {
        google.answerWith(google.idToken("google-1", "New.Person@Example.com", NONCE));

        signInWithGoogle()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.emailVerified")
                .isEqualTo(true)
                .jsonPath("$.accessToken")
                .isNotEmpty();

        Map<String, Object> user = userRow("new.person@example.com"); // stored lower-case
        assertThat(user.get("google_subject")).isEqualTo("google-1");
        assertThat(user.get("password_hash")).isNull();
        assertThat(user.get("email_verified")).isEqualTo(true);
    }

    @Test
    void the_same_google_account_comes_back_to_the_same_account() {
        google.answerWith(google.idToken("google-1", "p@example.com", NONCE));
        signInWithGoogle().expectStatus().isOk();
        signInWithGoogle().expectStatus().isOk();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM app.users", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void an_unconfirmed_account_with_the_same_email_is_joined_and_its_password_removed() {
        // Somebody registered this address without ever proving they own it. Keeping their
        // password after the real owner arrives through Google would hand them the account.
        register("owner@example.com");
        google.answerWith(google.idToken("google-1", "owner@example.com", NONCE));

        signInWithGoogle().expectStatus().isOk();

        Map<String, Object> user = userRow("owner@example.com");
        assertThat(user.get("google_subject")).isEqualTo("google-1");
        assertThat(user.get("password_hash")).isNull();
        assertThat(user.get("email_verified")).isEqualTo(true);
        passwordLogin("owner@example.com").expectStatus().isUnauthorized();
    }

    @Test
    void a_confirmed_account_with_the_same_email_is_joined_and_keeps_its_password() {
        register("owner@example.com");
        jdbc.update("UPDATE app.users SET email_verified = true WHERE email = 'owner@example.com'");
        google.answerWith(google.idToken("google-1", "owner@example.com", NONCE));

        signInWithGoogle().expectStatus().isOk();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM app.users", Integer.class))
                .isEqualTo(1);
        passwordLogin("owner@example.com").expectStatus().isOk(); // both ways in work
    }

    @Test
    void an_email_google_has_not_confirmed_logs_nobody_in() {
        google.answerWith(
                google.idToken("google-1", "p@example.com", NONCE, claims -> claims.claim("email_verified", false)));

        signInWithGoogle().expectStatus().isUnauthorized();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM app.users", Integer.class))
                .isZero();
    }

    @Test
    void an_email_already_joined_to_another_google_account_is_not_taken_over() {
        google.answerWith(google.idToken("google-1", "p@example.com", NONCE));
        signInWithGoogle().expectStatus().isOk();

        google.answerWith(google.idToken("google-2", "p@example.com", NONCE));
        signInWithGoogle().expectStatus().isUnauthorized();

        assertThat(userRow("p@example.com").get("google_subject")).isEqualTo("google-1");
    }

    @Test
    void a_failed_google_check_is_a_plain_401() {
        google.refuseTheCode();

        signInWithGoogle()
                .expectStatus()
                .isUnauthorized()
                .expectBody()
                .jsonPath("$.error")
                .isEqualTo("Google sign-in did not work. Please try again.");
    }

    @Test
    void a_password_login_to_a_google_only_account_says_only_the_usual_thing() {
        google.answerWith(google.idToken("google-1", "p@example.com", NONCE));
        signInWithGoogle().expectStatus().isOk();

        // Same 401 and words as a wrong password: this must not reveal that the address uses Google.
        passwordLogin("p@example.com")
                .expectStatus()
                .isUnauthorized()
                .expectBody()
                .jsonPath("$.error")
                .isEqualTo("Email or password is not correct");
    }

    @Test
    void a_malformed_request_is_refused_before_google_is_asked() {
        client.post()
                .uri("/api/v1/auth/google")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"code\":\"c\",\"codeVerifier\":\"too-short\",\"nonce\":\"" + NONCE + "\"}")
                .exchange()
                .expectStatus()
                .isBadRequest();
    }

    private RestTestClient.ResponseSpec signInWithGoogle() {
        return client.post()
                .uri("/api/v1/auth/google")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"code\":\"the-code\",\"codeVerifier\":\"%s\",\"nonce\":\"%s\"}"
                        .formatted("v".repeat(43), NONCE))
                .exchange();
    }

    private void register(String email) {
        client.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"%s\",\"password\":\"%s\"}".formatted(email, PASSWORD))
                .exchange()
                .expectStatus()
                .isAccepted();
    }

    private RestTestClient.ResponseSpec passwordLogin(String email) {
        return client.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"%s\",\"password\":\"%s\"}".formatted(email, PASSWORD))
                .exchange();
    }

    private Map<String, Object> userRow(String email) {
        return jdbc.queryForMap(
                "SELECT google_subject, password_hash, email_verified FROM app.users WHERE email = ?", email);
    }
}
