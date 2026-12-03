import { useState } from "react";
import { GitCompare } from "lucide-react";
import { Button } from "@/components/ui/button";
import CompareWithOldSoftwareDialog from "./CompareWithOldSoftwareDialog";

/** Parallel-run tools for the Catalog page: shown while migration mode is on. */
const MigrationTools = ({ onSwitchedOver }: { onSwitchedOver: () => void }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          <GitCompare className="mr-1.5 h-4 w-4" /> Compare with old software
        </Button>
      </div>
      <CompareWithOldSoftwareDialog open={open} onOpenChange={setOpen} onSwitchedOver={onSwitchedOver} />
    </>
  );
};

export default MigrationTools;
