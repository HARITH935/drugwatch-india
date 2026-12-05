package in.drugwatch.api;

import in.drugwatch.api.auth.domain.AccessTokens;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.client.RestTestClient;

/** The guest-token endpoint over HTTP: what it accepts, refuses, and never caches. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import({TestDatabase.class, TestRedis.class})
class GuestTokenHttpTest {

    @Autowired
    RestTestClient anonymous;

    @Autowired
    AccessTokens tokens;

    RestTestClient client;

    @BeforeEach
    void asAVerifiedReader() {
        client = anonymous
                .mutate()
                .defaultHeader("Authorization", TestTokens.verifiedReader(tokens))
                .build();
    }

    @Test
    void a_stranger_gets_no_guest_token() {
        // Was public (plan §10, "Public (rate-limited)"). A guest token opens a window onto the
        // CDSCO data, so since ADR 0022 it needs an account with a confirmed email.
        anonymous
                .post()
                .uri("/api/v1/dashboards/states/guest-token")
                .exchange()
                .expectStatus()
                .isUnauthorized();
    }

    @Test
    void an_unconfirmed_account_gets_no_guest_token() {
        anonymous
                .post()
                .uri("/api/v1/dashboards/states/guest-token")
                .header("Authorization", TestTokens.unverifiedReader(tokens))
                .exchange()
                .expectStatus()
                .isForbidden();
    }

    @Test
    void a_confirmed_account_gets_past_the_filter_chain() {
        // 503 means it got through security and tried to reach Superset, which is unreachable in
        // tests - not 401 or 403.
        client.post()
                .uri("/api/v1/dashboards/states/guest-token")
                .exchange()
                .expectStatus()
                .isEqualTo(503);
    }

    @Test
    void an_unlisted_dashboard_is_a_404() {
        client.post()
                .uri("/api/v1/dashboards/some-internal-dashboard/guest-token")
                .exchange()
                .expectStatus()
                .isNotFound()
                .expectBody()
                .jsonPath("$.error")
                .isEqualTo("No such dashboard");
    }

    @Test
    void a_key_that_could_not_be_a_key_is_refused_before_the_lookup() {
        client.post()
                .uri("/api/v1/dashboards/Not_A_Valid_KEY/guest-token")
                .exchange()
                .expectStatus()
                .isBadRequest();
    }

    @Test
    void the_token_endpoint_is_a_post_so_nothing_caches_a_credential() {
        // A GET would be cached by a browser, a proxy or a CDN, and a cached bearer token is a
        // token handed to whoever asks next.
        client.get()
                .uri("/api/v1/dashboards/states/guest-token")
                .exchange()
                .expectStatus()
                .isEqualTo(405);
    }

    @Test
    void the_available_list_is_public_and_names_only_keys() {
        client.get()
                .uri("/api/v1/dashboards")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.dashboards")
                .isArray()
                .jsonPath("$.dashboards[0]")
                .isEqualTo("drug-classes");
    }

    @Test
    void an_error_response_names_no_internals() {
        client.post()
                .uri("/api/v1/dashboards/states/guest-token")
                .exchange()
                .expectBody(String.class)
                .consumeWith(response -> org.assertj.core.api.Assertions.assertThat(response.getResponseBody())
                        .doesNotContainIgnoringCase("superset")
                        .doesNotContain("8088")
                        .doesNotContain("uuid"));
    }
}
