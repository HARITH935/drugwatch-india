package in.drugwatch.api.drugs.domain;

import java.util.List;

/**
 * A medicine as CDSCO printed its name, with how often it has been reported. {@code brandNames}
 * lists every brand its findings were reported under (often none, sometimes several).
 */
public record DrugSummary(
        String drugId,
        String productName,
        String genericName,
        List<String> brandNames,
        String dosageForm,
        List<String> strengths,
        List<String> drugClasses,
        long findings,
        String firstAlertMonth,
        String lastAlertMonth) {

    public DrugSummary {
        // Never null, even when Redis hands back a summary cached before this field existed (the
        // cache keeps a drug page for 6 hours across deploys): the website reads
        // brandNames.length, and a null there would crash the page instead of showing no brands.
        brandNames = brandNames == null ? List.of() : List.copyOf(brandNames);
    }
}
