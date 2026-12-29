# Loading the WHO electronic Essential Medicines List

1. Open https://list.essentialmeds.org/ and, in the Export panel, choose **Excel (XLSX)** with all sections selected.
2. Dry run (touches nothing): `node tools/kb-import/load.ts --file <export.xlsx> --release <date> --dry-run`.
   Check the printed headers, the row count and the first row.
3. Check `npx supabase projects list` shows `atmelijhxsjzjixhdfcu`, then run the same command without `--dry-run`.

Every row arrives switched off, unreviewed and with its schedule unchecked. Approval is done on
`/superadmin/knowledge` by the platform owner. Loading a newer export switches off any row that changed.

Licence: CC BY 3.0 IGO. Attribution: "WHO electronic Essential Medicines List (eEML), World Health Organization.
Licence: CC BY 3.0 IGO." Do not use the list to promote products, use the WHO logo or suggest WHO endorsement.
See https://list.essentialmeds.org/licencing.

The column names are matched by header text. The reader was written without a real export in hand (the site was
down), so run the dry run first and check the output.
