import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useProfile } from "@/hooks/useProfile";
import { usePharmacyAccess } from "@/hooks/usePharmacyAccess";
import type { MedicineItem } from "@/lib/prescriptionMedicines";
import { DispenseDialog } from "./DispenseDialog";

interface DispenseButtonProps {
  prescriptionId: string;
  medicines: MedicineItem[];
  onDispensed: (saleId: string) => void;
}

/**
 * "Dispense" action for a prescription. Renders nothing unless the clinic has the pharmacy
 * feature, the caller may dispense (owner, or staff with pharmacy.dispense) and the prescription
 * lists medicines; the database enforces the same rule inside dispense_prescription.
 */
export function DispenseButton({ prescriptionId, medicines, onDispensed }: DispenseButtonProps) {
  const { can } = useProfile();
  const { visible } = usePharmacyAccess();
  const [open, setOpen] = useState(false);

  if (!visible || !can("pharmacy.dispense") || medicines.length === 0) return null;

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>Dispense</Button>
      {open && (
        <DispenseDialog
          open={open}
          onOpenChange={setOpen}
          prescriptionId={prescriptionId}
          medicines={medicines}
          onDispensed={onDispensed}
        />
      )}
    </>
  );
}

export default DispenseButton;
