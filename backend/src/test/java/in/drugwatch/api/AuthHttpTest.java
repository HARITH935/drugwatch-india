package in.drugwatch.api;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.client.RestTestClient;

/**
 * The auth endpoints and the filter chain over real HTTP.
 *
 * <p>What is protected matters as much as what works: the default here is deny, so an endpoint
 * added later is closed until somebody opens it deliberately.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import(TestDatabase.class)
// Both: the gold fixture because one test calls a public data endpoint, and the delete so each
// test starts with no accounts. Loading gold here rather than relying on another test class
// having loaded it is what keeps this independent of test order - the container is shared.
@Sql("classpath:db/gold-fixture.sql")
@Sql(statements = "DELETE FROM app.users", executionPhase = Sql.ExecutionPhase.BEFORE_TEST_METHOD)
class AuthHttpTest {

    @Autowired
    RestTestClient client;

    @MockitoBean
    JavaMailSender mail;

    @Autowired
    JdbcTemplate jdbc;

    private void register(String email, String password) {
        client.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"%s\",\"password\":\"%s\"}".formatted(email, password))
                .exchange()
                .expectStatus()
                .isAccepted();
    }

    private String loginAndGetAccessToken(String email, String password) {
        var body = client.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"%s\",\"password\":\"%s\"}".formatted(email, password))
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody(String.class)
                .returnResult()
                .getResponseBody();
        return body.replaceAll(".*\"accessToken\"\\s*:\\s*\"([^\"]+)\".*", "$1");
    }

    // ------------------------------------------------------------------ the public surface

    @Test
    void the_data_is_open_to_anyone_and_the_watchlist_is_not() {
        // ADR 0024 reopened the data (ADR 0022 had required a confirmed email): a stranger, an
        // unconfirmed account and a confirmed one all read it. A watchlist is personal, so it
        // still needs an account.
        client.get().uri("/api/v1/alerts/latest").exchange().expectStatus().isOk();
        client.get()
                .uri("/api/v1/manufacturers/search?q=Marvex")
                .exchange()
                .expectStatus()
                .isOk();

        register("reader@example.com", "a-long-enough-password");
        String unconfirmed = loginAndGetAccessToken("reader@example.com", "a-long-enough-password");
        client.get()
                .uri("/api/v1/alerts/latest")
                .header("Authorization", "Bearer " + unconfirmed)
                .exchange()
                .expectStatus()
                .isOk();

        client.get().uri("/api/v1/watchlist").exchange().expectStatus().isUnauthorized();
    }

    @Test
    void registering_answers_the_same_whether_or_not_the_address_is_taken() {
        // The response bytes are compared, not just the status: a different message would be the
        // same oracle in a different coat.
        register("reader@example.com", "a-long-enough-password");

        var first = client.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"taken-later@example.com\",\"password\":\"a-long-enough-password\"}")
                .exchange()
                .expectStatus()
                .isAccepted()
                .expectBody(String.class)
                .returnResult()
                .getResponseBody();

        var second = client.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"reader@example.com\",\"password\":\"a-long-enough-password\"}")
                .exchange()
                .expectStatus()
                .isAccepted()
                .expectBody(String.class)
                .returnResult()
                .getResponseBody();

        assertThat(second).isEqualTo(first);
    }

    @Test
    void google_sign_in_is_off_until_it_is_configured() {
        // No GOOGLE_CLIENT_ID/SECRET in this context: a 503 the website can show as "use your
        // email instead", not a 401 that reads as a wrong account.
        client.post()
                .uri("/api/v1/auth/google")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"code\":\"c\",\"codeVerifier\":\"%s\",\"nonce\":\"nonce-of-this-sign-in\"}"
                        .formatted("v".repeat(43)))
                .exchange()
                .expectStatus()
                .isEqualTo(503);
    }

    @Test
    void a_short_password_is_refused() {
        client.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"reader@example.com\",\"password\":\"short\"}")
                .exchange()
                .expectStatus()
                .isBadRequest()
                .expectBody()
                .jsonPath("$.detail.password")
                .exists();
    }

    @Test
    void something_that_is_not_an_email_is_refused() {
        client.post()
                .uri("/api/v1/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"not-an-email\",\"password\":\"a-long-enough-password\"}")
                .exchange()
                .expectStatus()
                .isBadRequest();
    }

    // ------------------------------------------------------------------ login and tokens

    @Test
    void logging_in_returns_a_usable_token() {
        register("reader@example.com", "a-long-enough-password");

        assertThat(loginAndGetAccessToken("reader@example.com", "a-long-enough-password"))
                .isNotBlank()
                .contains("."); // a JWT has three dot-separated parts
    }

    @Test
    void the_wrong_password_is_a_401_that_says_nothing_useful() {
        register("reader@example.com", "a-long-enough-password");

        client.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"reader@example.com\",\"password\":\"wrong-password-here\"}")
                .exchange()
                .expectStatus()
                .isUnauthorized()
                .expectBody()
                .jsonPath("$.error")
                .isEqualTo("Email or password is not correct");
    }

    @Test
    void an_unknown_address_fails_with_the_identical_message() {
        client.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"nobody@example.com\",\"password\":\"a-long-enough-password\"}")
                .exchange()
                .expectStatus()
                .isUnauthorized()
                .expectBody()
                .jsonPath("$.error")
                .isEqualTo("Email or password is not correct");
    }

    @Test
    void a_password_never_appears_in_a_response() {
        register("reader@example.com", "a-long-enough-password");

        var body = client.post()
                .uri("/api/v1/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .body("{\"email\":\"reader@example.com\",\"password\":\"a-long-enough-password\"}")
                .exchange()
                .expectBody(String.class)
                .returnResult()
                .getResponseBody();

        assertThat(body).doesNotContain("a-long-enough-password").doesNotContain("passwordHash");
    }

    // ------------------------------------------------------------------ what is protected

    @Test
    void an_authenticated_endpoint_refuses_an_anonymous_caller() {
        // The property being checked is the filter chain denying by default, not the endpoint.
        client.get().uri("/api/v1/watchlist").exchange().expectStatus().isUnauthorized();
    }

    @Test
    void an_invented_token_is_refused() {
        client.get()
                .uri("/api/v1/watchlist")
                .header("Authorization", "Bearer not.a.real.token")
                .exchange()
                .expectStatus()
                .isUnauthorized();
    }

    @Test
    void a_token_signed_with_the_wrong_key_is_refused() {
        // The signature is the whole point: without verification anybody could write their own
        // "subject" claim and become any user.
        String forged = "eyJhbGciOiJIUzI1NiJ9"
                + ".eyJzdWIiOiIxIiwic2NvcGUiOiJST0xFX0FETUlOIn0"
                + ".aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

        client.get()
                .uri("/api/v1/watchlist")
                .header("Authorization", "Bearer " + forged)
                .exchange()
                .expectStatus()
                .isUnauthorized();
    }

    @Test
    void a_real_token_reaches_a_protected_endpoint() {
        register("reader@example.com", "a-long-enough-password");
        String token = loginAndGetAccessToken("reader@example.com", "a-long-enough-password");

        // Step 3 asserted 404 here, because the watchlist did not exist yet and the point was
        // only that the request got past authentication. Step 4 built it, so the stronger
        // assertion is available: the token identifies the caller and the endpoint answers.
        client.get()
                .uri("/api/v1/watchlist")
                .header("Authorization", "Bearer " + token)
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.watches")
                .isEmpty();
    }
}
