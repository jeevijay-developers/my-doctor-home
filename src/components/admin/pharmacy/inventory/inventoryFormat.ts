export const fmtDate = (iso: string) =>
  new Date(iso.length <= 10 ? iso + "T00:00:00Z" : iso).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
export const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
export const fmtMoney = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);
export const fmtQty = (n: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(n);
