import { useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SPECIALIZATIONS } from "@/lib/specializations";

interface Props {
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}

/** Searchable specialization picker; the list scrolls inside the popover, also inside dialogs and on small screens. */
export default function SpecializationSelect({ value, onValueChange, placeholder = "Select specialization", className }: Props) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className={cn("w-full justify-between font-normal", !value && "text-muted-foreground", className)}
        >
          <span className="truncate">{value || placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
        collisionPadding={12}
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        <Command>
          <CommandInput placeholder="Search specialization..." />
          <CommandList className="max-h-[min(18rem,var(--radix-popover-content-available-height))] overscroll-contain">
            <CommandEmpty>No match. Choose Other to type your own.</CommandEmpty>
            <CommandGroup>
              {SPECIALIZATIONS.map((s) => (
                <CommandItem
                  key={s}
                  value={s}
                  onSelect={() => {
                    onValueChange(s);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("mr-2 h-4 w-4", s === value ? "opacity-100" : "opacity-0")} />
                  {s}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
