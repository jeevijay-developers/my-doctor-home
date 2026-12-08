import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { cn } from "@/lib/utils";

export interface CatalogItem {
  id: string;
  name: string;
  brand_name: string | null;
  generic_name: string | null;
  strength: string | null;
  unit_of_measure: string;
}

export const itemLabel = (i: CatalogItem) => `${i.name}${i.strength && !i.name.includes(i.strength) ? ` ${i.strength}` : ""}`;

export default function ItemPicker({ items, value, onChange }: { items: CatalogItem[]; value: string | null; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = items.find((i) => i.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between font-normal">
          <span className="truncate">{selected ? itemLabel(selected) : "Select catalog item"}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
        <Command>
          <CommandInput placeholder="Search name, brand or generic" />
          <CommandList>
            <CommandEmpty>No matching item.</CommandEmpty>
            <CommandGroup>
              {items.map((i) => (
                <CommandItem
                  key={i.id}
                  value={`${i.name} ${i.brand_name ?? ""} ${i.generic_name ?? ""} ${i.id}`}
                  onSelect={() => { onChange(i.id); setOpen(false); }}
                >
                  <Check className={cn("mr-2 h-4 w-4", i.id === value ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{itemLabel(i)}</span>
                  {i.generic_name && <span className="ml-2 truncate text-xs text-muted-foreground">{i.generic_name}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
