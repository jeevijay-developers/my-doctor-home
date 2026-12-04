import { useState } from "react";

interface Props {
  code: string | null;
  link: string | null;
}

// No code or link yet: only the empty message shows (no placeholder code, no buttons).
const ReferralLinkCard = ({ code, link }: Props) => {
  const [copied, setCopied] = useState(false);
  const ready = Boolean(code && link);

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the link is still visible to copy by hand */
    }
  };

  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-5">
      <h2 className="font-heading text-lg font-bold text-[#0D1B6E]">Your referral link</h2>
      {!ready ? (
        <p className="mt-3 text-sm text-slate-600">Your referral link will appear here soon.</p>
      ) : (
        <>
          <div className="mt-3">
            <div className="text-xs text-slate-600">Your code</div>
            <div className="font-heading text-2xl font-bold tracking-wide text-[#0D1B6E]">{code}</div>
            <div className="break-all text-xs text-slate-600">{link}</div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={copy}
              className="rounded-md border border-[#E2E8F0] px-3 py-2.5 text-sm font-medium text-[#0D1B6E] hover:bg-slate-50"
            >
              {copied ? "Copied" : "Copy link"}
            </button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Join Doctylia and get your own booking website: ${link}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md bg-[#047857] px-3 py-2.5 text-center text-sm font-semibold text-white hover:opacity-90"
            >
              Share on WhatsApp
            </a>
          </div>
        </>
      )}
    </div>
  );
};

export default ReferralLinkCard;
