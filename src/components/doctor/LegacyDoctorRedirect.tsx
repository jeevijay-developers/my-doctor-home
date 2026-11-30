import { useEffect } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { resolveClinicSlug } from "@/lib/clinicSlugResolve";

/**
 * Old per-doctor address (/dr/:slug/doctor/:doctorSlug). A clinic has one website now, so this lands
 * on the clinic page at its Doctors section. If :slug is an old clinic address it goes straight to the
 * current one (one hop, not two).
 */
export default function LegacyDoctorRedirect() {
  const { slug = "" } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  useEffect(() => {
    let active = true;
    (async () => {
      const current = await resolveClinicSlug(slug);
      if (active) navigate(`/dr/${encodeURIComponent(current ?? slug)}#doctors`, { replace: true });
    })();
    return () => {
      active = false;
    };
  }, [slug, navigate]);
  return null;
}
