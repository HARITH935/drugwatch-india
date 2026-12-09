package in.drugwatch.api.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.Test;

/** The website key's start-up rule, without a server: a short key is refused, not run with. */
class RateLimitFilterTest {

    @Test
    void a_key_short_enough_to_guess_stops_the_api_from_starting() {
        assertThatThrownBy(() -> new RateLimitFilter(null, 60, "too-short"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("WEBSITE_PROXY_KEY");
    }

    @Test
    void no_key_at_all_is_fine_and_simply_trusts_no_visitor_header() {
        assertThat(new RateLimitFilter(null, 60, "")).isNotNull();
    }
}
