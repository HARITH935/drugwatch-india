package in.drugwatch.api;

import static org.assertj.core.api.Assertions.assertThat;

import in.drugwatch.api.auth.domain.AccessTokens;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.jdbc.Sql;
import org.springframework.test.web.servlet.client.RestTestClient;

/** The Jan Aushadhi price endpoints over real HTTP (ADR 0023): what they answer, who may ask. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import(TestDatabase.class)
@Sql("classpath:db/gold-fixture.sql")
class PriceHttpTest {

    @Autowired
    RestTestClient anonymous;

    @Autowired
    AccessTokens tokens;

    private RestTestClient as(String authorization) {
        return anonymous.mutate().defaultHeader("Authorization", authorization).build();
    }

    @Test
    void a_drug_gets_its_exact_matches_cheapest_first_with_the_source_and_the_caveats() {
        as(TestTokens.verifiedReader(tokens))
                .get()
                .uri("/api/v1/prices/drugs/d1")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.matches.length()")
                .isEqualTo(2)
                .jsonPath("$.matches[0].mrp")
                .isEqualTo(12.5)
                .jsonPath("$.matches[0].packSize")
                .isEqualTo("10's")
                .jsonPath("$.snapshotMonth")
                .isEqualTo("2026-12")
                .jsonPath("$.sourceUrl")
                .isEqualTo("https://janaushadhi.gov.in/product-portfolio/product-mrp-list")
                .jsonPath("$.note")
                .value(note -> assertThat((String) note).contains("does not mean no Jan Aushadhi generic exists"))
                .jsonPath("$.disclaimer")
                .value(text -> assertThat((String) text).contains("ask a doctor or pharmacist"));
    }

    @Test
    void a_drug_without_an_exact_match_gets_an_empty_list_not_a_404() {
        as(TestTokens.verifiedReader(tokens))
                .get()
                .uri("/api/v1/prices/drugs/d4")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.matches.length()")
                .isEqualTo(0)
                .jsonPath("$.snapshotMonth")
                .isEqualTo("2026-12");
    }

    @Test
    void the_name_search_serves_the_newest_snapshot_only() {
        as(TestTokens.verifiedReader(tokens))
                .get()
                .uri("/api/v1/prices/compare?salt=zyntophil")
                .exchange()
                .expectStatus()
                .isOk()
                .expectBody()
                .jsonPath("$.matches.length()")
                .isEqualTo(2) // p0 is the 2026-11 price of 101: superseded, never shown
                .jsonPath("$.matches[0].snapshotMonth")
                .isEqualTo("2026-12")
                .jsonPath("$.matches[1].snapshotMonth")
                .isEqualTo("2026-12");
    }

    @Test
    void a_salt_too_short_to_mean_anything_is_refused() {
        as(TestTokens.verifiedReader(tokens))
                .get()
                .uri("/api/v1/prices/compare?salt=zy")
                .exchange()
                .expectStatus()
                .isBadRequest();
    }

    @Test
    void prices_need_a_confirmed_email_like_every_other_data_address() {
        anonymous.get().uri("/api/v1/prices/drugs/d1").exchange().expectStatus().isUnauthorized();
        as(TestTokens.unverifiedReader(tokens))
                .get()
                .uri("/api/v1/prices/compare?salt=zyntophil")
                .exchange()
                .expectStatus()
                .isForbidden();
    }
}
