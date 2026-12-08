import { Navigate, Route, Routes } from "react-router-dom";
import MrLayout from "@/components/mr/MrLayout";
import MrHome from "@/components/mr/MrHome";
import MyDoctorsTab from "@/components/mr/MyDoctorsTab";
import MrDoctorDetail from "@/components/mr/MrDoctorDetail";
import MoneyTab from "@/components/mr/MoneyTab";
import PlansTab from "@/components/mr/PlansTab";
import ProfileTab from "@/components/mr/ProfileTab";
import MrSupport from "@/components/mr/MrSupport";

// Mounted at /mr/* behind MrRoute.
const MrDashboard = () => (
  <Routes>
    <Route element={<MrLayout />}>
      <Route index element={<MrHome />} />
      <Route path="doctors" element={<MyDoctorsTab />} />
      <Route path="doctors/:doctorId" element={<MrDoctorDetail />} />
      <Route path="money" element={<MoneyTab />} />
      <Route path="plans" element={<PlansTab />} />
      <Route path="profile" element={<ProfileTab />} />
      <Route path="support" element={<MrSupport />} />
      <Route path="*" element={<Navigate to="/mr" replace />} />
    </Route>
  </Routes>
);

export default MrDashboard;
