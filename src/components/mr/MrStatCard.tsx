interface Props {
  label: string;
  value: string;
  /** small line under the value */
  sub?: string;
  loading?: boolean;
  /** the navy highlight card */
  dark?: boolean;
}

// White, 12px radius, light border. The dark variant is the "Earned this month" card.
const MrStatCard = ({ label, value, sub, loading = false, dark = false }: Props) => (
  <div
    className={
      dark
        ? "rounded-xl border border-[#0D1B6E] dark:border-white/15 bg-[#0D1B6E] p-5 text-white"
        : "rounded-xl border border-[#E2E8F0] dark:border-border bg-white dark:bg-card p-5"
    }
    aria-busy={loading || undefined}
  >
    <div className={dark ? "text-sm text-white/90" : "text-sm text-slate-600 dark:text-muted-foreground"}>{label}</div>
    <div className={`mt-1 font-heading text-3xl font-bold ${dark ? "text-white" : "text-[#0D1B6E] dark:text-foreground"}`}>
      {loading ? "–" : value}
    </div>
    {sub && <div className={`mt-1 text-xs ${dark ? "font-semibold text-[#C6E234]" : "text-slate-600 dark:text-muted-foreground"}`}>{sub}</div>}
  </div>
);

export default MrStatCard;
