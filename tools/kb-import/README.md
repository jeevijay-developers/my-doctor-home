# Loading the WHO electronic Essential Medicines List

1. Open https://list.essentialmeds.org/ (it can be slow) and use the Export panel with every field ticked. Export
   twice: **Excel (XLSX)** and **Word (DOCX)**. The Excel file says which medicines are on the list; only the Word
   file has age groups, age and weight restrictions, list type and footnotes.
2. Dry run (touches nothing):
   `node tools/kb-import/load.ts --file <export.xlsx> --details <export.docx> --release <date> --dry-run`.
   Check the row count, "Left out" and "Limits not found".
3. Check `npx supabase projects list` shows `atmelijhxsjzjixhdfcu`, then run the same command without `--dry-run`.

Every row arrives switched off, unreviewed and with its schedule unchecked. Approval is done on
`/superadmin/knowledge` by the platform owner. Loading a newer export switches off any row that changed.

Licence: CC BY 3.0 IGO. The attribution and the adaptation disclaimer WHO asks for are stored in `kb_sources.attribution`
and shown under every suggestion.
Do not use the list to promote products, use the WHO logo or suggest WHO endorsement.
See https://list.essentialmeds.org/licencing.

What the loader does with the export:

- Rows marked `Removed` are medicines WHO took off the list. They are never loaded.
- One row per medicine and indication, carrying every limit of that pair.
- A therapeutic alternative takes the limits of the medicine it is listed under.
- Some rows (mostly antibiotic first and second choices) have no limits in the Word file; they say so.

Columns are matched by header text. A missing column or an unknown `Status` value stops the load.

## Review sheets

`make-review-sheet.py` (usage at the top of the file) writes an Excel sheet of chosen conditions for a doctor to fill
in. The platform owner uploads the filled file with "Upload review sheet" on `/superadmin/knowledge`, which shows what
it will do before writing. Rows that changed since the sheet was made are refused.
