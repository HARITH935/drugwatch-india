package in.drugwatch.api.manufacturers.api;

import in.drugwatch.api.manufacturers.domain.ManufacturerService;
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
 * Plan §10: {@code GET /api/v1/manufacturers/{id}}, plus {@code GET /api/v1/manufacturers/search}
 * (2026-12-07). Needs a confirmed email (ADR 0022).
 */
@RestController
@SecurityRequirement(name = "bearer-token")
@Tag(name = "Manufacturers", description = "One manufacturer's reported findings, and the search that finds it")
@RequestMapping("/api/v1/manufacturers")
@Validated
public class ManufacturerController {

    private final ManufacturerService manufacturers;

    ManufacturerController(ManufacturerService manufacturers) {
        this.manufacturers = manufacturers;
    }

    @Operation(
            summary = "One manufacturer's reporting history",
            description = "The findings reported against this manufacturer, by month and by product."
                    + " Spurious reports are excluded: the company named on a counterfeit pack is the"
                    + " brand that was copied, not the maker of that pack.")
    @GetMapping("/{id}")
    public ManufacturerService.ManufacturerPage page(@PathVariable @NotBlank @Size(max = 64) String id) {
        return manufacturers.page(id);
    }

    @Operation(
            summary = "Find a manufacturer by name",
            description = "Matches the company's name and every spelling CDSCO printed for it."
                    + " Ranked by how close the name is, then alphabetically - never by how many"
                    + " batches were reported.")
    // A literal path wins over /{id} in Spring's matching, so "search" is never read as an id.
    @GetMapping("/search")
    public ManufacturerService.ManufacturerSearchResult search(
            // Three characters minimum, as for medicines: "pha" already matches hundreds.
            @RequestParam @NotBlank @Size(min = 3, max = 120) String q,
            @RequestParam(defaultValue = "20") @Min(1) @Max(50) int limit) {
        return manufacturers.search(q, limit);
    }
}
