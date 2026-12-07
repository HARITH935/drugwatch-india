import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

// Same plain-GET-form pattern as DrugSearchForm: works with no JavaScript, lands on a
// bookmarkable ?q=... URL.
export function ManufacturerSearchForm({ defaultValue }: { defaultValue?: string }) {
  return (
    <form action="/manufacturers/search" className="flex flex-wrap gap-2" role="search">
      <label htmlFor="q" className="sr-only">
        Company name
      </label>
      <Input
        id="q"
        name="q"
        required
        minLength={3}
        maxLength={120}
        defaultValue={defaultValue}
        placeholder="e.g. Century Nova"
        className="max-w-sm"
      />
      <Button type="submit">Search</Button>
    </form>
  );
}
