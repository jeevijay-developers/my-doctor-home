import { Label } from "@/components/ui/label";

export const DEFAULT_SERVICE = "Consultation";

export type ServiceOption = { name: string; price: number };

type Props = {
  value: string;
  services: ServiceOption[];
  onChange: (name: string, price: number | null) => void;
};

/** What is being billed: the clinic's active services, "Consultation" first. */
const ServiceSelect = ({ value, services, onChange }: Props) => {
  const names = [...new Set([DEFAULT_SERVICE, ...services.map((s) => s.name.trim()).filter(Boolean)])];
  const priceOf = (name: string) => services.find((s) => s.name.trim() === name)?.price ?? null;
  return (
    <div className="space-y-1.5">
      <Label htmlFor="new-appt-service">Service</Label>
      <select
        id="new-appt-service" value={value} onChange={(e) => onChange(e.target.value, priceOf(e.target.value))}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </div>
  );
};

export default ServiceSelect;
