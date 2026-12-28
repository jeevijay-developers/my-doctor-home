# Drug list importer (NRCeS Common Drug Codes for India)

Loads the official national drug list into `drug_master` (source `nrces`). It runs from a developer machine against the
linked Supabase project; there is no import button in the app.

Files: `cdci.ts` (pure parser: `parseTsv`, `mapForm`, `splitGeneric`, `buildRows`), `load.ts` (the command line tool),
`cdci.test.ts` (tests, no database), `fixtures/` (a five-line sample of each file).

## 1. Download a release

1. Download the flat-file package from NRCeS:
   <https://nrces.in/download/files/zip/CommonDrugCodesForIndia_FlatFilePackage.zip>
2. Unzip it into its own empty folder. The tool needs these five tab-separated files (it also looks one folder deep):
   `BrandMaster.txt`, `ProductMaster.txt`, `GenericMaster.txt`, `SupplierMaster.txt`, `RouteOfAdministrationMaster.txt` (the route codes in
   `GenericMaster.txt` are turned into names with it).
3. Note the release date printed on the NRCeS download page (for example `2026-12-15`). It is the `--release` value.
   Releases must go forward in date: the database refuses a release older than one already finished.

## 2. Dry run (touches nothing)

```sh
node tools/drug-import/load.ts --dir <unzipped folder> --release 2026-12-15 --dry-run
```

It prints the SHA-256 of `BrandMaster.txt`, how many rows were built, how many records were left out and why, and writes
the SQL files (one per batch of 1,000 rows, plus `finish.sql`) into a temp folder so they can be read. A dry run starts no
process and opens no connection. Options: `--batch-size <1-2000>`, `--out <folder>` for the SQL files, `--allow-incomplete` to go on when more than 5% of the records were left out or no brand row was built (otherwise the tool stops before sending anything). A missing expected column stops the tool with a message naming the file and column.

What becomes a row: one row per brand (`source_code` `b:<brand id>`, joined to its product name, generic and supplier)
and one generic-only row per generic (`g:<generic id>`, no brand). Forms are mapped to tablet, capsule, syrup, injection,
ointment, drops or other. Strength keeps only whole strengths up to 60 characters (cut at a ` + ` boundary), and every text is cut to the `drug_master` limits. The
source has no schedule column, so no schedule is sent: the database stores every official row's schedule as unknown.
Clinical text in the files (indications, interactions, contra-indications) is not imported.

## 3. Run the import

```sh
node tools/drug-import/load.ts --dir <unzipped folder> --release 2026-12-15
```

Needs `npx supabase` logged in and linked to the project. Each batch file is run in order with
`npx supabase db query --linked -f <file>` (`import_drug_source_batch('nrces', <release>, ...)`). If any batch fails the
tool stops before finishing the release; fix the cause and run the same command again (batches are safe to repeat). After
the last batch it calls `finish_drug_source_release`, which retires official rows the release no longer lists (they are
never deleted; old prescriptions still resolve them by id). It prints totals, how many rows the database skipped and
rejected, and the count per reason.

## Licence and attribution

The Common Drug Codes for India are published by the National Resource Centre for EHR Standards (NRCeS), Ministry of
Health and Family Welfare, Government of India, developed by C-DAC Pune, under the Creative Commons Attribution 4.0
licence (CC BY 4.0). Redistribution and derived products are allowed within India with attribution. Brand names remain
the property of their owners.

Attribution text to show wherever imported drugs appear:

> Drug data: NRCeS Common Drug Codes for India (CC BY 4.0)
