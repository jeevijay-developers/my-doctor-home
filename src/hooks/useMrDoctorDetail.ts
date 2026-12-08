import { useQuery } from "@tanstack/react-query";
import { getMyMrDoctorDetail } from "@/lib/mrCommissionApi";

export function useMrDoctorDetail(doctorId: string | undefined) {
  return useQuery({
    queryKey: ["mr-doctor-detail", doctorId],
    queryFn: () => getMyMrDoctorDetail(doctorId as string),
    enabled: !!doctorId,
    staleTime: 30_000,
    retry: false,
  });
}
