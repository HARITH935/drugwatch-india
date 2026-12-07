package in.drugwatch.api.manufacturers.domain;

import in.drugwatch.api.config.CacheConfig;
import in.drugwatch.api.shared.NotFoundException;
import in.drugwatch.api.shared.PublicNotes;
import java.sql.ResultSet;
import java.util.List;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * The manufacturer page (plan §4.4).
 *
 * <p>This is the page the project's ethics rules bear on hardest, because it is the one that names
 * a company. Three things follow:
 *
 * <ul>
 *   <li><b>Spurious findings cannot appear here at all.</b> Not by a filter - by the data: those
 *       rows carry no {@code manufacturer_id} in gold (Phase 4), so there is nothing to join. The
 *       company printed on a counterfeit pack is the brand that was copied.
 *   <li><b>The count is of reported batches, never of "failures by this company".</b> The wording
 *       is in the response, so a client cannot label the number something stronger.
 *   <li><b>How often the company appears is given next to how long it has been in the archive.</b>
 *       A company with 12 findings over 8 years and one with 12 in a single month read very
 *       differently, and a bare count hides the difference.
 * </ul>
 */
@Service
public class ManufacturerService {

    private final JdbcClient jdbc;

    ManufacturerService(DataSource dataSource) {
        this.jdbc = JdbcClient.create(dataSource);
    }

    @Cacheable(cacheNames = CacheConfig.MANUFACTURER_PAGES, keyGenerator = "dataVersionKeyGenerator")
    public ManufacturerPage page(String manufacturerId) {
        Manufacturer manufacturer = find(manufacturerId).orElseThrow(() -> new NotFoundException("No such company"));
        return new ManufacturerPage(
                manufacturer, medicinesFor(manufacturerId), REPORTED_BATCHES_MEANING, PublicNotes.DISCLAIMER);
    }

    /**
     * Company name search (2026-12-07), so a reader can reach a company's page without first
     * finding one of its batches.
     *
     * <p>Matches the merged name and every spelling CDSCO printed for it ({@code name_variants},
     * Phase 4), so "Century Nova" finds the company however its alerts spelled it. Like the drug
     * search: {@code %} is pg_trgm similarity (survives a typo) and ILIKE catches a part of a
     * longer name.
     *
     * <p><b>Ranked by how close the name is, then alphabetically - never by how many batches were
     * reported.</b> A search box that put the most-reported companies first would read as a
     * "worst offenders" list, which is exactly the reading CLAUDE.md §6 rules out: a count is
     * reporting history, and sampling is not random.
     */
    @Cacheable(cacheNames = CacheConfig.MANUFACTURER_SEARCHES, keyGenerator = "dataVersionKeyGenerator")
    public ManufacturerSearchResult search(String text, int limit) {
        String trimmed = text.trim();
        List<Manufacturer> matches = jdbc.sql(MANUFACTURER_WITH_COUNTS
                        + """
                        WHERE m.canonical_name % :text
                           OR m.canonical_name ILIKE '%' || :text || '%'
                           OR EXISTS (SELECT 1 FROM unnest(m.name_variants) AS variant
                                      WHERE variant ILIKE '%' || :text || '%')
                        """
                        + GROUP_BY
                        + " ORDER BY similarity(m.canonical_name, :text) DESC, m.canonical_name LIMIT :limit")
                .param("text", trimmed)
                .param("limit", limit)
                .query(ManufacturerService::toManufacturer)
                .list();
        return new ManufacturerSearchResult(
                text, matches, SEARCH_NOTE, REPORTED_BATCHES_MEANING, PublicNotes.DISCLAIMER);
    }

    private Optional<Manufacturer> find(String manufacturerId) {
        return jdbc.sql(MANUFACTURER_WITH_COUNTS + " WHERE m.manufacturer_id = :id " + GROUP_BY)
                .param("id", manufacturerId)
                .query(ManufacturerService::toManufacturer)
                .optional();
    }

    /** A company with its counts. Shared by the page and the search, so both say the same. */
    private static final String MANUFACTURER_WITH_COUNTS = """
            SELECT m.manufacturer_id, m.canonical_name, m.state_name,
                   m.first_alert_month, m.last_alert_month,
                   count(f.sample_id) AS reported_batches,
                   count(DISTINCT f.alert_month) AS alert_months,
                   count(DISTINCT f.drug_id) AS distinct_medicines
            FROM gold.dim_manufacturer m
            LEFT JOIN gold.fact_nsq_sample f ON f.manufacturer_id = m.manufacturer_id
            """;

    private static final String GROUP_BY = """
             GROUP BY m.manufacturer_id, m.canonical_name, m.state_name,
                      m.first_alert_month, m.last_alert_month
            """;

    private static Manufacturer toManufacturer(ResultSet row, int number) throws java.sql.SQLException {
        return new Manufacturer(
                row.getString("manufacturer_id"),
                row.getString("canonical_name"),
                row.getString("state_name"),
                row.getString("first_alert_month"),
                row.getString("last_alert_month"),
                row.getLong("reported_batches"),
                row.getLong("alert_months"),
                row.getLong("distinct_medicines"));
    }

    private List<ReportedMedicine> medicinesFor(String manufacturerId) {
        return jdbc.sql("""
                        SELECT d.drug_id, d.product_name, count(*) AS reported_batches,
                               max(f.alert_month) AS last_alert_month
                        FROM gold.fact_nsq_sample f
                        JOIN gold.dim_drug d ON d.drug_id = f.drug_id
                        WHERE f.manufacturer_id = :id
                        GROUP BY d.drug_id, d.product_name
                        ORDER BY count(*) DESC, max(f.alert_month) DESC
                        LIMIT 100
                        """)
                .param("id", manufacturerId)
                .query((ResultSet row, int number) -> new ReportedMedicine(
                        row.getString("drug_id"),
                        row.getString("product_name"),
                        row.getLong("reported_batches"),
                        row.getString("last_alert_month")))
                .list();
    }

    private static final String REPORTED_BATCHES_MEANING =
            "These are batches of this company's medicines that a government laboratory reported."
                    + " Each finding is about one tested batch. Sampling is not random, so a larger"
                    + " number can mean more testing rather than more problems, and this is a record"
                    + " of reporting history rather than of quality.";

    /**
     * Said on every search result. Phase 4 merged company names conservatively (a missed merge
     * is better than a wrong one), so one company can still be listed twice - and a reader who
     * finds no match must not read that as a clean record.
     */
    private static final String SEARCH_NOTE =
            "Companies are listed under the names CDSCO printed. Names were merged only when the"
                    + " match was certain, so one company can appear more than once. A company that"
                    + " is not listed has no reported batch in this archive; that does not mean its"
                    + " medicines were tested and found safe.";

    /** A company as the archive knows it. */
    public record Manufacturer(
            String manufacturerId,
            String name,
            String state,
            String firstAlertMonth,
            String lastAlertMonth,
            long reportedBatches,
            long alertMonths,
            long distinctMedicines) {}

    /** One of its medicines, with how many of its batches have been reported. */
    public record ReportedMedicine(String drugId, String productName, long reportedBatches, String lastAlertMonth) {}

    /** Search results: the matching companies, and how to read them. */
    public record ManufacturerSearchResult(
            String query, List<Manufacturer> matches, String note, String meaning, String disclaimer) {}

    /** The page. */
    public record ManufacturerPage(
            Manufacturer manufacturer, List<ReportedMedicine> medicines, String meaning, String disclaimer) {}
}
