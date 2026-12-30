"""Builds the guideline review sheet a doctor fills in; the owner uploads it on /superadmin/knowledge.

Usage (from the repo root, needs `pip install openpyxl` and the linked Supabase project; read-only):
    python tools/kb-import/make-review-sheet.py . docs/guideline-review-general-practice.xlsx
The column, sheet and label names are what src/lib/rx/kbSheet.ts reads: change them together.
"""
import json, subprocess, shutil, sys

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.worksheet.datavalidation import DataValidation

repo, out = sys.argv[1], sys.argv[2]
LABELS = [
    "Acute pharyngitis", "Acute sinusitis", "Acute otitis media", "Allergic rhinitis", "Asthma",
    "Bacterial pneumonia (Community-acquired pneumonia - mild to moderate)",
    "Essential hypertension", "Type 2 diabetes mellitus", "Hypothyroidism",
    "Gastro-oesophageal reflux disease", "Diarrhoea",
    "Infectious gastroenteritis or colitis without specification of infectious agent",
    "Constipation", "Nausea or vomiting", "Migraine", "Pain", "Iron deficiency anaemia",
    "Vitamin D deficiency", "Infectious cystitis", "Dermatophytosis", "Scabies",
]


def query(sql):
    npx = shutil.which("npx")
    res = subprocess.run([npx, "supabase", "db", "query", "--linked", sql.replace("\n", " ")],
                         cwd=repo, capture_output=True, encoding="utf-8")
    text = res.stdout
    start = text.find("{")
    if start < 0:
        raise SystemExit(res.stderr[-800:])
    return json.JSONDecoder().raw_decode(text[start:])[0]["rows"]


quoted = ",".join("'" + x.replace("'", "''") + "'" for x in LABELS)
rows = query(f"""select r.id, c.label, r.medicine, r.list_type, r.children_list, r.formulations, r.restrictions, r.aware_group
from kb_recommendations r join kb_conditions c on c.id = r.condition_id
where r.is_active and c.label in ({quoted}) order by c.label, r.list_type, r.medicine""")
source = query("select s.attribution, s.licence, r.release from kb_sources s join kb_releases r on r.source = s.code order by r.started_at desc limit 1")[0]
extra = query("select label from kb_conditions where label ilike '%dengue%' or label ilike '%fever%' order by label")

by = {}
for r in rows:
    by.setdefault(r["label"], []).append(r)
missing = [x for x in LABELS if x not in by]

wb = Workbook()
bold = Font(bold=True)
head = PatternFill("solid", fgColor="DCE6F1")
fill_in = PatternFill("solid", fgColor="FFF7D6")
wrap = Alignment(wrap_text=True, vertical="top")


def table(ws, header, widths, data, yellow):
    ws.append(header)
    for row in data:
        ws.append(row)
    for i, w in enumerate(widths):
        ws.column_dimensions[chr(65 + i)].width = w
    for row in ws.iter_rows():
        for c in row:
            c.alignment = wrap
            if c.row == 1:
                c.font, c.fill = bold, head
            elif c.column_letter in yellow:
                c.fill = fill_in
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


def choices(ws, col, values):
    dv = DataValidation(type="list", formula1='"' + values + '"', allow_blank=True)
    ws.add_data_validation(dv)
    dv.add(f"{col}2:{col}{ws.max_row}")


intro = wb.active
intro.title = "Read first"
for line in [
    "Guideline medicine suggestions: review sheet for General Practice",
    "",
    "These medicines come from the WHO electronic Essential Medicines List. Nobody has checked them for use in India yet.",
    "A medicine is suggested to doctors only after a reviewer approves it. A suggestion adds the generic name only: no strength, no dose.",
    "",
    "1. Sheet 'Medicines': for each row choose Approve or Reject. For every approved row, choose the India drug schedule.",
    "2. Sheet 'Condition names': add the words you actually type as a diagnosis (for example a shorter or everyday name).",
    "3. Sheet 'Medicines': if something is missing, add it at the bottom with the source you are relying on.",
    "",
    "The 21 conditions are a suggested starting set, not a clinical ranking. Remove or add as you see fit.",
    "",
    "Reviewer name:",
    "Medical registration number:",
    "Date of review (DD/MM/YYYY):",
    "",
    f"Source: {source['attribution']}",
    f"Licence: {source['licence']}. Release loaded: {source['release']}.",
]:
    intro.append([line])
intro.column_dimensions["A"].width = 110
intro.column_dimensions["B"].width = 34
for c in intro["A"]:
    c.alignment = wrap
intro["A1"].font = Font(bold=True, size=14)
for c in intro["A"]:
    if str(c.value).startswith(("Reviewer name", "Medical registration", "Date of review")):
        c.font = bold
        intro.cell(row=c.row, column=2).fill = fill_in

meds = wb.create_sheet("Medicines")
data = [[label, r["medicine"], (r["list_type"] or "").title(), "Yes" if r["children_list"] else "",
         r["formulations"] or "", r["restrictions"] or "", (r["aware_group"] or "").title(), "", "", "", r["id"]]
        for label in LABELS for r in by.get(label, [])]
table(meds, ["Condition (WHO name)", "Medicine", "WHO list", "Children's list", "Forms in the WHO list",
             "WHO limits", "Antibiotic group (AWaRe)", "Approve / Reject", "India schedule", "Reviewer note", "Row ID"],
      [30, 28, 14, 10, 40, 34, 14, 14, 14, 34, 38], data, {"H", "I", "J"})
choices(meds, "H", "Approve,Reject")
choices(meds, "I", "None,H,H1,X,NDPS,Unknown")

names = wb.create_sheet("Condition names")
table(names, ["Condition (WHO name)", "Medicines listed", "Keep this condition? (Yes / No)", "Other names you would type, separated by commas"],
      [60, 12, 18, 60], [[label, len(by.get(label, [])), "", ""] for label in LABELS if label in by], {"C", "D"})
choices(names, "C", "Yes,No")

wb.save(out)
print("rows", len(data), "conditions", len(by), "missing", missing)
print("fever/dengue conditions:", [r["label"] for r in extra])
