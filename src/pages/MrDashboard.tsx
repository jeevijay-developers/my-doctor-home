// Placeholder shell for an approved MR. Referral links, the doctors-referred
// list and earnings are a later phase of the MR program — this just confirms
// the signup → approval → access path works end to end.
const MrDashboard = () => {
  return (
    <div className="min-h-screen flex items-center justify-center bg-secondary px-4">
      <div className="max-w-md w-full bg-card rounded-2xl shadow-xl border border-border p-8 text-center space-y-2">
        <h1 className="font-heading font-bold text-xl text-primary">Welcome to Doctylia MR</h1>
        <p className="text-sm text-muted-foreground">Your account is approved. Your MR dashboard is coming soon.</p>
      </div>
    </div>
  );
};

export default MrDashboard;
