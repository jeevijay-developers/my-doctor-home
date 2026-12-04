import { memo } from "react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AmountInput } from "@/components/ui/amount-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import LockedFeatureCard from "@/components/admin/LockedFeatureCard";
import type { ComponentProps } from "react";
import type { UpdateSetting } from "./types";

type Props = {
  isPremium: boolean;
  featuresLoading: boolean;
  lockedSource: ComponentProps<typeof LockedFeatureCard>["source"];
  showOnline: boolean | undefined;
  onlineFee: number | undefined;
  onlineDuration: number | undefined;
  updateSetting: UpdateSetting;
};

const OnlineConsultationSection = ({ isPremium, featuresLoading, lockedSource, showOnline, onlineFee, onlineDuration, updateSetting }: Props) => (
  <>
            {isPremium ? (
            <AccordionItem value="online" className="border rounded-xl px-4">
              <AccordionTrigger className="text-sm font-semibold text-primary">
                <div className="flex items-center justify-between w-full pr-2">
                  Online Consultation
                  <Switch checked={showOnline ?? false} onCheckedChange={(v) => updateSetting("show_online_consultation", v)} onClick={(e) => e.stopPropagation()} />
                </div>
              </AccordionTrigger>
              <AccordionContent className="space-y-3 pb-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div><Label>Fee ₹</Label><AmountInput value={onlineFee || 500} onChange={(e) => updateSetting("online_fee", e.target.value === "" ? 0 : Number(e.target.value))} /></div>
                  <div>
                    <Label>Duration</Label>
                    <Select value={String(onlineDuration || 30)} onValueChange={(v) => updateSetting("online_duration", Number(v))}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="15">15 min</SelectItem>
                        <SelectItem value="30">30 min</SelectItem>
                        <SelectItem value="45">45 min</SelectItem>
                        <SelectItem value="60">60 min</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Video consultations are powered by Zoom. Unique meeting links will be generated automatically upon booking.
                </p>
              </AccordionContent>
            </AccordionItem>
            ) : featuresLoading ? (
              <div className="border rounded-xl px-4 py-3 text-sm text-muted-foreground">Checking your plan…</div>
            ) : (
              <div className="border rounded-xl px-4 py-3">
                <LockedFeatureCard
                  featureName="Online Consultation"
                  description="Video consultations via Zoom, with fee and duration settings. Available on Premium."
                  source={lockedSource}
                />
              </div>
            )}
  </>
);

export default memo(OnlineConsultationSection);
