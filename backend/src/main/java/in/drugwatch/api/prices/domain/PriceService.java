package in.drugwatch.api.prices.domain;

import in.drugwatch.api.config.CacheConfig;
import java.util.List;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.stereotype.Service;

/** Jan Aushadhi price comparison (plan §10 {@code /prices/compare}; ADR 0023). */
@Service
public class PriceService {

    /** PMBI's own public page for the list, so a reader can check a price at the source. */
    public static final String SOURCE_URL = "https://janaushadhi.gov.in/product-portfolio/product-mrp-list";

    /** Who publishes the prices. Credited on every response, as CDSCO is on every alert. */
    public static final String SOURCE =
            "Pharmaceuticals & Medical Devices Bureau of India (PMBI), Jan Aushadhi Product & MRP List";

    /** Required with every price. Prices are not advice; a switch is a clinical decision. */
    public static final String DISCLAIMER = "Not medical advice. Prices are for information only:"
            + " ask a doctor or pharmacist before changing any medicine.";

    /**
     * What an exact match is, and what its absence is not. Matches are deliberately strict (a
     * missed match is better than a wrong one), so many medicines with a real Jan Aushadhi
     * equivalent will show none.
     */
    public static final String MATCH_NOTE = "Shown only where the ingredients, dosage form and strength"
            + " are exactly the same as printed. No match here does not mean no Jan Aushadhi generic"
            + " exists: check the full list at the source.";

    /** Search results are by name only, so the reader must compare strength and form themselves. */
    public static final String SEARCH_NOTE = "Matched by name only. Check that the strength and dosage"
            + " form are the ones you need; MRP is for the pack size shown.";

    private final PriceRepository prices;

    PriceService(PriceRepository prices) {
        this.prices = prices;
    }

    @Cacheable(cacheNames = CacheConfig.DRUG_PRICES, keyGenerator = "dataVersionKeyGenerator")
    public DrugPrices forDrug(String drugId) {
        return new DrugPrices(
                drugId,
                prices.exactMatchesFor(drugId),
                prices.latestSnapshotMonth().orElse(null),
                MATCH_NOTE,
                SOURCE,
                SOURCE_URL,
                DISCLAIMER);
    }

    @Cacheable(cacheNames = CacheConfig.PRICE_SEARCHES, keyGenerator = "dataVersionKeyGenerator")
    public PriceSearchResult search(String text, int limit) {
        return new PriceSearchResult(
                text,
                prices.search(text.trim(), limit),
                prices.latestSnapshotMonth().orElse(null),
                SEARCH_NOTE,
                SOURCE,
                SOURCE_URL,
                DISCLAIMER);
    }

    /** The Jan Aushadhi products that are exactly one CDSCO medicine. */
    public record DrugPrices(
            String drugId,
            List<JanAushadhiPrice> matches,
            String snapshotMonth,
            String note,
            String source,
            String sourceUrl,
            String disclaimer) {}

    /** Jan Aushadhi products found by name. */
    public record PriceSearchResult(
            String query,
            List<JanAushadhiPrice> matches,
            String snapshotMonth,
            String note,
            String source,
            String sourceUrl,
            String disclaimer) {}
}
