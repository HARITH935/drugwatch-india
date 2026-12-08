package in.drugwatch.api.prices.api;

import in.drugwatch.api.prices.domain.PriceService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Plan §10's price comparison, Jan Aushadhi only (ADR 0023). Needs a confirmed email, like every
 * other address that serves CDSCO or Jan Aushadhi data (ADR 0022).
 */
@RestController
@SecurityRequirement(name = "bearer-token")
@Tag(name = "Prices", description = "Jan Aushadhi generic medicines and their MRPs")
@RequestMapping("/api/v1/prices")
@Validated
public class PriceController {

    private final PriceService prices;

    PriceController(PriceService prices) {
        this.prices = prices;
    }

    @Operation(
            summary = "Jan Aushadhi medicines by name",
            description = "Products from the newest Jan Aushadhi list whose name contains or nearly"
                    + " matches the text (e.g. a salt: \"telmisartan\"). Matched by name only.")
    @GetMapping("/compare")
    public PriceService.PriceSearchResult compare(
            // Three characters minimum, as for the drug search: shorter matches most of the list.
            @RequestParam @NotBlank @Size(min = 3, max = 120) String salt,
            @RequestParam(defaultValue = "20") @Min(1) @Max(50) int limit) {
        return prices.search(salt, limit);
    }

    @Operation(
            summary = "Jan Aushadhi medicines exactly matching one CDSCO medicine",
            description = "Products with the same ingredients, dosage form and strength as the"
                    + " medicine's printed name. Strict on purpose: no match does not mean none exists.")
    @GetMapping("/drugs/{id}")
    public PriceService.DrugPrices forDrug(@PathVariable @NotBlank @Size(max = 64) String id) {
        return prices.forDrug(id);
    }
}
