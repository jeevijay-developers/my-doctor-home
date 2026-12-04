import { Navigate, Route, Routes } from "react-router-dom";
import { IndianRupee, Layers, LayoutDashboard, Stethoscope } from "lucide-react";
import MrLayout from "@/components/mr/MrLayout";
import MrComingSoon from "@/components/mr/MrComingSoon";
import ProfileTab from "@/components/mr/ProfileTab";

// Mounted at /mr/* behind MrRoute. Only Profile is live for now; the other tabs are placeholders.
const MrDashboard = () => (
  <Routes>
    <Route element={<MrLayout />}>
      <Route index element={<MrComingSoon icon={LayoutDashboard} title="Home" line="Your summary will appear here." />} />
      <Route path="doctors" element={<MrComingSoon icon={Stethoscope} title="My Doctors" line="The doctors you invite will appear here." />} />
      <Route path="money" element={<MrComingSoon icon={IndianRupee} title="Money" line="Your earnings will appear here." />} />
      <Route path="plans" element={<MrComingSoon icon={Layers} title="Plans" line="Doctylia plans to pitch will appear here." />} />
      <Route path="profile" element={<ProfileTab />} />
      <Route path="*" element={<Navigate to="/mr" replace />} />
    </Route>
  </Routes>
);

export default MrDashboard;
