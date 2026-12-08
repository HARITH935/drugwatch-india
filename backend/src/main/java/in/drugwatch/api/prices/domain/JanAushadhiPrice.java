package in.drugwatch.api.prices.domain;

import java.math.BigDecimal;

/**
 * One Jan Aushadhi product and its MRP, as PMBI lists it (ADR 0023).
 *
 * @param code PMBI's own product code, the one its website shows
 * @param productName the generic name as PMBI lists it
 * @param group PMBI's therapeutic group, e.g. "Central Nervous System (CNS)"
 * @param packSize the pack the MRP is for: "10's", "100 ml"
 * @param mrp rupees for one pack; never zero (an unpublished price has no row)
 * @param snapshotMonth the month the list was collected, "YYYY-MM"
 */
public record JanAushadhiPrice(
        String code, String productName, String group, String packSize, BigDecimal mrp, String snapshotMonth) {}
