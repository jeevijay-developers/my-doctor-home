import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";

// Split out of DashboardHome so recharts loads as its own chunk, after the first paint.
const RevenueChart = ({ data }: { data: { day: string; value: number }[] }) => (
  <ResponsiveContainer width="100%" height="100%">
    <LineChart data={data} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
      <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
      {/* `stroke` only colors the axis line; tick text needs an explicit fill (default #666 fails on dark cards) */}
      <XAxis dataKey="day" fontSize={12} tick={{ fill: "hsl(var(--muted-foreground))" }} interval="preserveStartEnd" tickLine={false} axisLine={false} />
      <YAxis fontSize={12} tick={{ fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} allowDecimals={false} />
      <Tooltip
        formatter={(v: unknown) => [`₹${Number(v).toLocaleString("en-IN")}`, "Revenue"]}
        contentStyle={{
          fontSize: 12,
          borderRadius: 10,
          background: "hsl(var(--popover))",
          color: "hsl(var(--popover-foreground))",
          border: "1px solid hsl(var(--border))",
          boxShadow: "var(--shadow-md)",
        }}
      />
      {/* Primary royal reads against both themes; teal (the old stroke) is ~1.9:1 on white */}
      <Line
        type="monotone"
        dataKey="value"
        stroke="hsl(var(--primary))"
        strokeWidth={2.5}
        dot={false}
        activeDot={{ r: 5, strokeWidth: 2, stroke: "hsl(var(--card))" }}
      />
    </LineChart>
  </ResponsiveContainer>
);

export default RevenueChart;
