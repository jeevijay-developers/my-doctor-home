import { memo } from "react";

type Props = {
  previewUrl: string;
  previewWidth: string;
  previewKey: number;
  mobileView: "edit" | "preview";
  previewRef: React.RefObject<HTMLIFrameElement>;
  onLoad: () => void;
};

// The live preview frame. Memoised so typing in the editor does not re-render the browser chrome around it
// (the frame itself is updated through postMessage, never remounted).
const PreviewPane = ({ previewUrl, previewWidth, previewKey, mobileView, previewRef, onLoad }: Props) => (
        <div className={`${mobileView === "edit" ? "hidden lg:flex" : "flex"} min-w-0 flex-1 items-start justify-center overflow-auto bg-secondary p-2 sm:p-4 lg:p-6`}>
          <div className="bg-card rounded-xl shadow-lg overflow-hidden transition-all duration-300" style={{ width: previewWidth, maxWidth: "100%" }}>
            <div className="bg-secondary px-4 py-2 flex items-center gap-2 border-b border-border">
              <div className="flex gap-1.5">
                <div className="w-3 h-3 rounded-full bg-destructive/40" />
                <div className="w-3 h-3 rounded-full bg-warning/40" />
                <div className="w-3 h-3 rounded-full bg-success/40" />
              </div>
              <div className="flex-1 text-center">
                <code className="text-xs text-muted-foreground">{previewUrl || "your-page.doctylia.com"}</code>
              </div>
            </div>
            {previewUrl ? (
              <iframe
                ref={previewRef}
                key={previewKey}
                src={previewUrl}
                // The site loads its data after the frame's load event; send now and again shortly after.
                onLoad={onLoad}
                className="w-full"
                style={{ height: "calc(100dvh - 12rem)", minHeight: 480 }}
                title="Preview"
              />
            ) : (
              <div className="flex items-center justify-center h-96 text-muted-foreground">
                Complete onboarding to see your website preview
              </div>
            )}
          </div>
        </div>
);

export default memo(PreviewPane);
