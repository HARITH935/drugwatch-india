import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

// One box for medicines AND companies (2026-12-07): with a box for each, readers typed a
// company into the medicine box and were told nothing matched. A plain GET form, like
// BatchSearchForm: works with no JavaScript and lands on a bookmarkable /search?q=... URL.
export function NameSearchForm({ defaultValue }: { defaultValue?: string }) {
  return (
    <form action="/search" className="flex flex-wrap gap-2" role="search">
      <label htmlFor="q" className="sr-only">
        Medicine or company name
      </label>
      <Input
        id="q"
        name="q"
        required
        minLength={3}
        maxLength={120}
        defaultValue={defaultValue}
        placeholder="e.g. Paracetamol or Century Nova"
        className="max-w-sm"
      />
      <Button type="submit">Search</Button>
    </form>
  );
}
