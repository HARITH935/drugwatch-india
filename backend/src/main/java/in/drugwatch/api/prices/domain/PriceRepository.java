package in.drugwatch.api.prices.domain;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Jan Aushadhi prices from the gold layer (ADR 0023): {@code gold.fact_price} for the newest
 * snapshot, and {@code gold.mart_price_compare} for the exact matches to a CDSCO product.
 *
 * <p>The matching rule lives in dbt, not here. This class only reads its answer, so the website,
 * the API and any SQL a person runs all see the same matches.
 */
@Repository
public class PriceRepository {

    private final JdbcClient jdbc;

    PriceRepository(DataSource dataSource) {
        this.jdbc = JdbcClient.create(dataSource);
    }

    /** The Jan Aushadhi products that are exactly this CDSCO medicine, cheapest first. */
    public List<JanAushadhiPrice> exactMatchesFor(String drugId) {
        return jdbc.sql("""
                        SELECT jan_aushadhi_code AS code, jan_aushadhi_name AS product_name,
                               jan_aushadhi_group AS group_name, pack_size, price, snapshot_month
                        FROM gold.mart_price_compare
                        WHERE drug_id = :id
                        ORDER BY price, jan_aushadhi_code
                        """).param("id", drugId).query(PriceRepository::toPrice).list();
    }

    /**
     * Jan Aushadhi products whose name contains, or nearly matches, the text: the same trigram
     * search as the drug search, over the newest snapshot only.
     */
    public List<JanAushadhiPrice> search(String text, int limit) {
        return jdbc.sql("""
                        SELECT jan_aushadhi_code AS code, product_name, group_name, pack_size, price,
                               snapshot_month
                        FROM gold.fact_price
                        WHERE is_latest
                          -- `%` is pg_trgm's similarity operator, not a wildcard
                          AND (product_name % :text OR product_name ILIKE '%' || :text || '%')
                        ORDER BY similarity(product_name, :text) DESC, price, jan_aushadhi_code
                        LIMIT :limit
                        """)
                .param("text", text)
                .param("limit", limit)
                .query(PriceRepository::toPrice)
                .list();
    }

    /** The month of the newest price list, or empty before any has been loaded. */
    public Optional<String> latestSnapshotMonth() {
        return jdbc.sql("SELECT max(snapshot_month) FROM gold.fact_price")
                .query(String.class)
                .optional();
    }

    private static JanAushadhiPrice toPrice(ResultSet row, int rowNumber) throws SQLException {
        return new JanAushadhiPrice(
                row.getString("code"),
                row.getString("product_name"),
                row.getString("group_name"),
                row.getString("pack_size"),
                row.getBigDecimal("price"),
                row.getString("snapshot_month"));
    }
}
