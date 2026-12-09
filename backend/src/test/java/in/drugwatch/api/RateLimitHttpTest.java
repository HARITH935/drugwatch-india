package in.drugwatch.api;

import static org.assertj.core.api.Assertions.assertThat;

import in.drugwatch.api.auth.domain.AccessTokens;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.client.RestTestClient;

/**
 * The rate limit over HTTP. The limit is set to 5 per minute for this class only.
 *
 * <p>What is <b>not</b> limited matters as much: the limiter must not sit in front of logging in
 * or the watchlist, where a shared office IP would lock out everybody after a few requests.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import({TestDatabase.class, TestRedis.class})
@Sql("classpath:db/gold-fixture.sql")
// The limit is the subject here, so it is set low for this class only. Every other HTTP test
// shares the same Redis, and a low global limit would spend their budget too.
@org.springframework.test.context.TestPropertySource(
        properties = {
            "drugwatch.rate-limit.per-minute=5",
            "drugwatch.rate-limit.website-key=" + RateLimitHttpTest.WEBSITE_KEY
        })
class RateLimitHttpTest {

    static final String WEBSITE_KEY = "test-website-key-0123456789abcdef0123456789";

    @Autowired
    RestTestClient client;

    @Autowired
    StringRedisTemplate redis;

    @Autowired
    AccessTokens tokens;

    @BeforeEach
    void asAVerifiedReader() {
        client = client.mutate()
                .defaultHeader("Authorization", TestTokens.verifiedReader(tokens))
                .build();
    }

    @BeforeEach
    void clearCounters() {
        // Every test starts with a fresh window; otherwise the first test spends the budget for
        // all of them.
        // Only the limiter's own keys. A FLUSHALL here also wiped every other test's keys, and
        // opened a connection that nothing closed.
        redis.delete(redis.keys("ratelimit:*"));
    }

    @Test
    void a_caller_within_the_limit_is_served() {
        client.get()
                .uri("/api/v1/alerts/latest")
                .exchange()
                .expectStatus()
                .isOk()
                .expectHeader()
                .exists("X-RateLimit-Remaining");
    }

    @Test
    void the_remaining_budget_counts_down() {
        String first = remainingAfterOneCall();
        String second = remainingAfterOneCall();

        // Sent on every response so a client can slow down on its own rather than being cut off.
        assertThat(Integer.parseInt(first)).isGreaterThan(Integer.parseInt(second));
    }

    @Test
    void a_caller_over_the_limit_gets_429_with_something_to_wait_for() {
        for (int i = 0; i < 5; i++) {
            client.get().uri("/api/v1/alerts/latest").exchange().expectStatus().isOk();
        }

        client.get()
                .uri("/api/v1/alerts/latest")
                .exchange()
                .expectStatus()
                .isEqualTo(429)
                .expectHeader()
                .exists("Retry-After")
                .expectBody()
                .jsonPath("$.detail.retryAfterSeconds")
                .exists()
                // Even at 429: a client that only renders the error path still shows it.
                .jsonPath("$.disclaimer")
                .isEqualTo("Not medical advice. Data from CDSCO public alerts.");
    }

    @Test
    void the_batch_checker_is_limited_too() {
        // It is the endpoint most worth protecting: one query per call against the whole archive.
        for (int i = 0; i < 5; i++) {
            client.get()
                    .uri("/api/v1/batches/search?drug=Zyntophil&batch=KA018")
                    .exchange()
                    .expectStatus()
                    .isOk();
        }

        client.get()
                .uri("/api/v1/batches/search?drug=Zyntophil&batch=KA018")
                .exchange()
                .expectStatus()
                .isEqualTo(429);
    }

    @Test
    void website_visitors_each_get_their_own_budget() {
        // Every website page is fetched by the same Next.js server; without this, one busy
        // visitor would spend everyone's budget.
        for (int i = 0; i < 5; i++) {
            asTheWebsiteFor("203.0.113.1").expectStatus().isOk();
        }
        asTheWebsiteFor("203.0.113.1").expectStatus().isEqualTo(429);
        asTheWebsiteFor("203.0.113.2").expectStatus().isOk(); // a different visitor is unaffected
    }

    @Test
    void a_visitor_header_without_the_key_is_ignored() {
        // Anyone can send the header. Without the key, a fresh "address" per call would be a way
        // out of the limit - so it counts against the real connection, and the 6th call is over.
        for (int i = 0; i < 5; i++) {
            visitorCall("198.51.100." + i, null).expectStatus().isOk();
        }
        visitorCall("198.51.100.99", null).expectStatus().isEqualTo(429);
    }

    @Test
    void a_wrong_key_counts_like_no_key() {
        for (int i = 0; i < 5; i++) {
            visitorCall("198.51.100." + i, WEBSITE_KEY + "x").expectStatus().isOk();
        }
        visitorCall("198.51.100.99", "not-the-key").expectStatus().isEqualTo(429);
    }

    @Test
    void with_the_key_only_an_address_is_accepted_as_a_visitor() {
        // The visitor value becomes part of a Redis key: anything but an IP literal falls back to
        // the connection's own address, so these five share one budget.
        for (String odd : new String[] {"x", "a b", "ratelimit:*", "1".repeat(50), "abc"}) {
            visitorCall(odd, WEBSITE_KEY).expectStatus().isOk();
        }
        visitorCall("not-an-ip", WEBSITE_KEY).expectStatus().isEqualTo(429);
    }

    @Test
    void logging_in_is_not_rate_limited_by_ip() {
        // A shared office or college IP would otherwise lock everybody out of their account after
        // a handful of attempts. Brute-force protection belongs per-account, not per-address.
        for (int i = 0; i < 8; i++) {
            client.post()
                    .uri("/api/v1/auth/login")
                    .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                    .body("{\"email\":\"nobody@example.com\",\"password\":\"a-long-enough-password\"}")
                    .exchange()
                    .expectStatus()
                    .isUnauthorized();
        }
    }

    @Test
    void health_is_not_rate_limited() {
        // An orchestrator polls it every fifteen seconds; limiting it would make the service
        // report itself unhealthy under its own monitoring.
        for (int i = 0; i < 8; i++) {
            client.get().uri("/actuator/health").exchange().expectStatus().isOk();
        }
    }

    private RestTestClient.ResponseSpec asTheWebsiteFor(String visitor) {
        return visitorCall(visitor, WEBSITE_KEY);
    }

    private RestTestClient.ResponseSpec visitorCall(String visitor, String key) {
        var request = client.get().uri("/api/v1/alerts/latest").header("X-DrugWatch-Visitor-IP", visitor);
        if (key != null) {
            request = request.header("X-DrugWatch-Website-Key", key);
        }
        return request.exchange();
    }

    private String remainingAfterOneCall() {
        return client.get()
                .uri("/api/v1/alerts/latest")
                .exchange()
                .expectStatus()
                .isOk()
                .returnResult(String.class)
                .getResponseHeaders()
                .getFirst("X-RateLimit-Remaining");
    }
}
