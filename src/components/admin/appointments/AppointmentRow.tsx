import { memo, useMemo } from "react";
import { Clock, MoreVertical, Video } from "lucide-react";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CLICKABLE_ROW_CLASSES, clickableRowProps, stopRowClick } from "@/lib/clickableRow";
import { canRecordVitalsFor } from "@/lib/rx/recordVitals";
import { canRescheduleAppointment, statusConfig, statusOptionsFor, type Appointment } from "./shared";

/** Props shared by the desktop row and the mobile card. Handlers must be stable (useCallback) for memo to help. */
type ItemProps = {
  appointment: Appointment;
  serialNumber: number;
  isSelected: boolean;
  isStaff: boolean;
  /** Treating doctor's display name, only in multi-doctor clinics (null otherwise). */
  doctorName: string | null;
  canEdit: boolean;
  canCancel: boolean;
  onView: (a: Appointment) => void;
  onToggle: (id: string) => void;
  onReschedule: (a: Appointment) => void;
  onStatusChange: (a: Appointment, nextStatus: string) => void;
  /** Opens the Record vitals dialog; leave out to hide the action. */
  onRecordVitals?: (a: Appointment) => void;
};

const useRowActions = (a: Appointment, canEdit: boolean, canCancel: boolean, hasVitals: boolean) => {
  const options = useMemo(() => statusOptionsFor(a.status, canEdit, canCancel), [a.status, canEdit, canCancel]);
  const reschedulable = canRescheduleAppointment(a.status, canEdit);
  const vitals = hasVitals && canEdit && canRecordVitalsFor(a.status);
  return { options, reschedulable, vitals };
};

/** Desktop table row. */
export const AppointmentRow = memo(function AppointmentRow({
  appointment: a, serialNumber, isSelected, isStaff, doctorName, canEdit, canCancel, onView, onToggle, onReschedule, onStatusChange, onRecordVitals,
}: ItemProps) {
  const sc = statusConfig[a.status] || statusConfig.pending;
  const { options, reschedulable, vitals } = useRowActions(a, canEdit, canCancel, !!onRecordVitals);
  return (
    <tr
      {...clickableRowProps(() => onView(a), `View appointment for ${a.patient_name}`)}
      className={`border-b border-border/60 last:border-0 transition-colors ${CLICKABLE_ROW_CLASSES} ${
        isSelected ? "bg-royal/5" : ""
      }`}
    >
      {!isStaff && (
        <td className="pl-4 pr-2 py-3 w-10" onClick={stopRowClick}>
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => onToggle(a.id)}
            aria-label={`Select appointment for ${a.patient_name}`}
            className="h-5 w-5 rounded"
          />
        </td>
      )}
      <td className="px-4 py-3 text-xs font-semibold text-muted-foreground" aria-label={`Appointment ${serialNumber}`}>
        #{serialNumber}
      </td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-royal/10 flex items-center justify-center text-sm font-bold text-royal flex-shrink-0">
            {a.patient_name?.charAt(0)?.toUpperCase() || "P"}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-medium text-foreground truncate block">
                {a.patient_name}
              </span>
            </div>
            <div className="text-xs text-muted-foreground truncate">{a.service_name}</div>
            {a.chief_complaint && <div className="text-xs text-foreground truncate max-w-[18rem]">{a.chief_complaint}</div>}
            {doctorName && (
              <Badge variant="outline" className="mt-0.5 text-[10px] font-normal text-muted-foreground">{doctorName}</Badge>
            )}
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
        <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{a.time_slot ? a.time_slot.slice(0, 5) : "Walk-in"}</span>
      </td>
      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">{a.date}</td>
      <td className="px-4 py-3">
        <Badge variant="outline" className={`text-[10px] capitalize ${a.appointment_type === "clinic" ? "bg-royal/10 text-royal border-royal/20" : "bg-teal/10 text-teal border-teal/20"}`}>
          {a.appointment_type}
        </Badge>
      </td>
      <td className="px-4 py-3">
        <Badge variant="outline" className={`text-[10px] capitalize ${sc.bg}`}>{sc.label}</Badge>
      </td>
      <td className="px-4 py-3 font-semibold text-foreground whitespace-nowrap">₹{a.amount}</td>
      <td className="px-4 py-3 w-10" onClick={stopRowClick}>
        {(options.length > 0 || reschedulable || vitals) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-10 w-10 md:h-7 md:w-7"
                aria-label={`Actions for ${a.patient_name}`}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {reschedulable && (
                <DropdownMenuItem onClick={() => onReschedule(a)}>
                  Reschedule
                </DropdownMenuItem>
              )}
              {vitals && (
                <DropdownMenuItem onClick={() => onRecordVitals!(a)}>Record vitals</DropdownMenuItem>
              )}
              {(reschedulable || vitals) && options.length > 0 && <DropdownMenuSeparator />}
              {options.map((o) => (
                <DropdownMenuItem key={o.next} onClick={() => onStatusChange(a, o.next)}>
                  {o.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </td>
    </tr>
  );
});

/** Mobile card. */
export const AppointmentCard = memo(function AppointmentCard({
  appointment: a, serialNumber, isSelected, isStaff, doctorName, canEdit, canCancel, onView, onToggle, onReschedule, onStatusChange, onRecordVitals,
}: ItemProps) {
  const sc = statusConfig[a.status] || statusConfig.pending;
  const { options, reschedulable, vitals } = useRowActions(a, canEdit, canCancel, !!onRecordVitals);
  return (
    <Card
      {...clickableRowProps(() => onView(a), `View appointment for ${a.patient_name}`)}
      className={`relative border-border/60 shadow-none transition-all ${CLICKABLE_ROW_CLASSES} ${
        isSelected ? "bg-royal/5" : ""
      }`}
    >
      <CardContent className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-6 text-center text-xs font-semibold text-muted-foreground" aria-label={`Appointment ${serialNumber}`}>
              #{serialNumber}
            </span>
            {!isStaff && (
              <Checkbox
                checked={isSelected}
                onCheckedChange={() => onToggle(a.id)}
                onClick={stopRowClick}
                aria-label={`Select appointment for ${a.patient_name}`}
                className="h-5 w-5 rounded"
              />
            )}
            <div className="w-10 h-10 rounded-full bg-royal/10 flex items-center justify-center text-sm font-bold text-royal flex-shrink-0">
              {a.patient_name?.charAt(0)?.toUpperCase() || "P"}
            </div>
            <div>
              <div className="font-medium text-foreground flex items-center gap-2">
                {a.patient_name}
              </div>
              <div className="text-xs text-muted-foreground flex items-center gap-2 flex-wrap">
                <span>{a.service_name}</span>
                <span>·</span>
                <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{a.time_slot ? a.time_slot.slice(0, 5) : "Walk-in"}</span>
                <span>·</span>
                <span>{a.date}</span>
                {doctorName && (
                  <Badge variant="outline" className="text-[10px] font-normal text-muted-foreground">{doctorName}</Badge>
                )}
              </div>
              {a.chief_complaint && <div className="text-xs text-foreground line-clamp-2 break-words">{a.chief_complaint}</div>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={`text-[10px] capitalize ${a.appointment_type === "clinic" ? "bg-royal/10 text-royal border-royal/20" : "bg-teal/10 text-teal border-teal/20"}`}>
              {a.appointment_type}
            </Badge>
            <Badge variant="outline" className={`text-[10px] capitalize ${sc.bg}`}>{sc.label}</Badge>
            {(a.reschedule_count ?? 0) > 0 && (
              <Badge variant="outline" className="text-[10px] bg-warning/10 text-warning border-warning/30">
                Rescheduled ({a.reschedule_count})
              </Badge>
            )}
            {a.appointment_type === "online" && a.status !== "cancelled" && a.status !== "completed" && (
              <Badge variant="outline" className="text-[10px] bg-teal/10 text-teal border-teal/20">
                <Video className="h-3 w-3 mr-1" /> Video call
              </Badge>
            )}
            <span className="font-semibold text-sm text-foreground">₹{a.amount}</span>
            {(options.length > 0 || reschedulable || vitals) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-10 w-10 md:h-7 md:w-7"
                    onClick={stopRowClick}
                    aria-label={`Actions for ${a.patient_name}`}
                  >
                    <MoreVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" onClick={stopRowClick}>
                  {reschedulable && (
                    <DropdownMenuItem onClick={() => onReschedule(a)}>
                      Reschedule
                    </DropdownMenuItem>
                  )}
                  {vitals && (
                    <DropdownMenuItem onClick={() => onRecordVitals!(a)}>Record vitals</DropdownMenuItem>
                  )}
                  {(reschedulable || vitals) && options.length > 0 && <DropdownMenuSeparator />}
                  {options.map((o) => (
                    <DropdownMenuItem key={o.next} onClick={() => onStatusChange(a, o.next)}>
                      {o.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
});
