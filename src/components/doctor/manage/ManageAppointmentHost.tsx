import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useDoctorData } from "@/contexts/DoctorContext";
import ManageAppointmentDialog from "./ManageAppointmentDialog";
import { ManageDialogContext, type ManagePrefill } from "./ManageDialogContext";

type Props = {
  /** True on `/dr/:slug/manage`: the dialog opens on arrival and closing it goes back to the site. */
  openOnMount?: boolean;
  children: ReactNode;
};

/**
 * Owns the "My appointment" dialog for the doctor's site and lets the navbar, footer and
 * booking confirmation open it (`useManageDialog`). Booking links carry the token and phone in
 * the URL fragment (never sent to servers or Referer headers; older links used the query
 * string, still accepted); they are read once and removed from the address bar.
 */
const ManageAppointmentHost = ({ openOnMount = false, children }: Props) => {
  const { profile } = useDoctorData();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [open, setOpen] = useState(openOnMount);
  const [prefill, setPrefill] = useState<ManagePrefill | null>(() => {
    if (!openOnMount) return null;
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const token = hash.get("token") || params.get("token") || "";
    const phone = hash.get("phone") || params.get("phone") || "";
    return token || phone ? { token, phone } : null;
  });

  // Take the token and phone out of the address bar and the browser history entry.
  useEffect(() => {
    if (!openOnMount) return;
    if (window.location.hash || params.get("token") || params.get("phone")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const api = useMemo(
    () => ({
      open: (next?: ManagePrefill) => {
        setPrefill(next && (next.token || next.phone) ? next : null);
        setOpen(true);
      },
    }),
    [],
  );

  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      // Arrived on /manage: closing returns to the doctor's page instead of leaving a bare URL.
      if (!next && openOnMount && profile?.slug) navigate(`/dr/${profile.slug}`, { replace: true });
    },
    [openOnMount, profile?.slug, navigate],
  );

  return (
    <ManageDialogContext.Provider value={api}>
      {children}
      <ManageAppointmentDialog open={open} onOpenChange={onOpenChange} prefill={prefill} />
    </ManageDialogContext.Provider>
  );
};

export default ManageAppointmentHost;
