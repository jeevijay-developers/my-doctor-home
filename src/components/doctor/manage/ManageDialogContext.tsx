import { createContext, useContext } from "react";

export type ManagePrefill = { token?: string; phone?: string };

/**
 * Lets any part of the doctor's site open the "My appointment" dialog without leaving the page.
 * It is null where no dialog is mounted (e.g. the blog pages), so callers keep a real link
 * to `/dr/:slug/manage` as the fallback, and that route opens the same dialog.
 */
export const ManageDialogContext = createContext<{ open: (prefill?: ManagePrefill) => void } | null>(null);

export const useManageDialog = () => useContext(ManageDialogContext);
