import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ERX_AI_LIMITS, buildInstructionPrompt, cleanInstructionOutput, handleErxAssist, looksIdentifying, parseInstructionRequest, readModelText,
  resolveErxClinic,
} from "./erxAi";

const LINE = { name: "Dolo 650", dose: "650 mg", frequency: "Morning, Evening/Night", duration: "5 days", instruction: "Take with water" };
const OK = { language: "en", lines: [LINE] };
const withLine = (over: Record<string, unknown>) => ({ language: "en", lines: [{ ...LINE, ...over }] });
const parsed = (raw: unknown) => {
  const r = parseInstructionRequest(raw);
  if (r.ok === false) throw new Error(r.error);
  return r.value;
};

describe("parseInstructionRequest", () => {
  it("accepts the documented request, trims it and leaves out empty optional fields", () => {
    expect(parsed(OK)).toEqual(OK);
    expect(parsed({ language: "hi", lines: [{ name: "  Dolo\n 650 ", dose: "", frequency: null }] }))
      .toEqual({ language: "hi", lines: [{ name: "Dolo 650" }] });
  });

  it("keeps comparison signs, which carry clinical meaning", () => {
    expect(parsed(withLine({ instruction: "Only if fever > 100 F" })).lines[0].instruction).toBe("Only if fever > 100 F");
  });

  it("refuses anything that is not the documented shape", () => {
    for (const raw of [
      null, "x", [], {}, { lines: [LINE] }, { language: "fr", lines: [LINE] }, { language: "en" },
      { language: "en", lines: [] }, { language: "en", lines: "Dolo" }, { language: "en", lines: [null] },
      { language: "en", lines: [["Dolo"]] }, withLine({ name: "" }), withLine({ name: 5 }), withLine({ dose: 650 }),
    ]) expect(parseInstructionRequest(raw).ok).toBe(false);
  });

  it("refuses unknown keys, so patient fields can never ride along, and does not echo them", () => {
    for (const raw of [{ ...OK, patient: "Asha" }, withLine({ patient_name: "Asha" }), withLine({ diagnosis: "Asha" })]) {
      const r = parseInstructionRequest(raw);
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toMatch(/Asha|patient_name|diagnosis/);
    }
  });

  it("allows 20 lines and refuses 21, and refuses (never cuts) long text", () => {
    expect(parsed({ language: "en", lines: Array(20).fill(LINE) }).lines).toHaveLength(20);
    expect(parseInstructionRequest({ language: "en", lines: Array(21).fill(LINE) }).ok).toBe(false);
    for (const key of ["name", "dose", "frequency", "duration", "instruction"] as const) {
      expect(parseInstructionRequest(withLine({ [key]: "x".repeat(ERX_AI_LIMITS[key]) })).ok).toBe(true);
      expect(parseInstructionRequest(withLine({ [key]: "x".repeat(ERX_AI_LIMITS[key] + 1) })).ok).toBe(false);
    }
  });

  it("refuses identifying text in every field without repeating it", () => {
    for (const key of ["name", "dose", "frequency", "duration", "instruction"]) {
      const r = parseInstructionRequest(withLine({ [key]: "call 9876543210" }));
      expect(r).toMatchObject({ ok: false, code: "IDENTIFYING_TEXT" });
      expect(JSON.stringify(r)).not.toContain("9876543210");
    }
  });
});

describe("looksIdentifying", () => {
  it.each([
    "9876543210", "5551234", "+91 98765 43210", "98765-43210", "(0141) 234 5678", "98765.43210", "9 8 7 6 5 4 3 2 1 0",
    "98765,43210", "९८७६५४३२१०", "９８７６５４３２１０", "98765\u200b43210", "DOB 12/05/1980", "12-05-1980",
    "asha@example.com", "asha @ example.com", "asha@okaxis",
    "Patient name: Asha", "patient  name - Asha", "Patient: Asha", "Name: Asha", "Name of patient Asha", "Pt. name Asha",
    "Phone: 12", "mobile no 12", "Age: 45", "45 years old", "45 yr old", "UHID 12", "MRN: 7", "Aadhaar 12", "Address: Kota",
    "मरीज का नाम: आशा", "रोगी का नाम आशा", "नाम: आशा", "उम्र: 45",
    "For Mrs. Sharma", "Give to Mr Sharma", "Smt. Asha", "S/O Ramesh", "0b6f1c1e-aaaa-4bbb-8ccc-abcdefabcdef",
    // Titles and relations, however they are typed.
    "For mrs sharma 45/F", "MR. Sharma, 45 yrs", "mr sharma", "mr. a sharma", "MR SHARMA", "Mr.Sharma", "mrs sharma", "MS SHARMA", "ms. asha", "smt asha",
    "shri ramesh", "Miss Asha", "give to miss asha", "Master Rohan", "master rohan", "Kumari Asha", "Baby of Sunita", "baby of asha",
    "Baby Asha", "B/O Sunita", "W/O Ramesh", "w/o ramesh", "c/o Ramesh", "wife of Ramesh",
    "श्रीमती आशा शर्मा", "श्री रमेश", "सुश्री आशा", "कुमारी आशा", "रोगी: आशा", "मरीज: आशा",
    // A name after "patient" or "name" without a colon.
    "Patient Asha Sharma, born 12/5/80", "Patient Asha Sharma", "patient Asha Sharma", "PATIENT ASHA", "Patient is Asha", "Pt Asha",
    "Name Asha", "name Asha", "name is Asha",
    // Age, sex and short dates.
    "45 yrs", "45y", "45 years", "45yo", "5 years male", "45/F", "45 / m", "45 M", "45 m", "45F", "45y/F", "45, F", "45 female", "M/45", "Female 45",
    // A label with any punctuation, or a Hindi label with none.
    "Name- Asha Sharma", "Name-Asha", "name-asha", "Name – Asha", "Name—Asha", "Name/Asha", "Name. asha", "Name (Asha)", "Name -- Asha", "Name_Asha",
    "Patient- Asha Sharma", "Patient -Asha", "Pt-Asha", "Pt.Asha", "Pt/Asha", "Patient (Asha)", "Patient, Asha", "Age- 45", "Age-45", "Age (45)", "Age. 45", "Sex- F",
    "Address- Kota", "Address-12 MG Road", "Phone- 98765", "Mobile no- 98765", "Phone no: 98765",
    "contact patient- Asha", "मरीज नाम- आशा", "मरीज- आशा", "मरीज़-आशा", "मरीज (आशा)", "नाम- आशा शर्मा", "नाम/आशा", "रोगी – आशा", "पता- कोटा", "उम्र- 45", "उम्र 45", "आयु (४५)",
    "मरीज आशा शर्मा", "मरीज़ आशा", "रोगी आशा", "नाम आशा", "नाम है आशा", "नाम Asha",
    "6 months old", "45 वर्ष", "5 साल की", "12/5/80", "1/1/1980", "1-1-1980", "1.1.1980", "born in May",
    // Record numbers.
    "Patient id: AB12", "patient id: 1234", "Patient ID: 1234", "Patient code: 1234", "patient no 1234", "OPD no. 1234", "OPD No: 1234", "OPD 1234", "opd-1234", "IPD no 55",
    "Reg no: 1234", "Reg No: 123456", "Regn. no 1234", "Registration no. 1234", "Registration number 1234", "Case no: 12", "File no. A/12", "CR No 1234", "ID: 12345", "ID 12345", "id no. 1234",
    "ओपीडी नंबर 1234", "पंजीकरण संख्या: 1234",
    // More name labels and relatives.
    "Surname: Shah", "surname shah", "First name Asha", "full name: asha", "naam: Asha", "naam asha", "Naam- Asha", "mareez: asha", "Marij - Asha", "mareez ka naam asha",
    "Father: Ramesh", "Husband: Ramesh", "husband - ramesh", "Guardian: Ramesh", "Relative: Ramesh", "Mother Sunita", "mother Sunita", "पति: रमेश", "पिता- रमेश",
    "patient asha sharma", "Give to patient asha sharma", "pt asha",
    // Written-out dates, sex and addresses.
    "12 Jan 1980", "12-Jan-1980", "12th January, 1980", "Jan 12, 1980", "12 May 1980", "12-Jan-80", "Jan 1980", "12 जनवरी 1980", "Birth date: 12 Jan", "Birthday 12 Jan", "D.O.B. 12 Jan", "year of birth 1980", "जन्म 1980",
    "Sex F", "sex male", "Gender female", "लिंग महिला", "Pincode: 302001", "PIN 302001", "pin code - 302 001", "पिन कोड 302001", "O.P.D. No 1234", "MRD no 123", "Token no 12", "Son: Rohan", "Attendant: Ramesh", "rogi asha", "1980 Jan 12", "Flat 4, MG Road, Jaipur 302001", "MG Road Jaipur 302001", "House no 12",
  ])("refuses %s", (text) => expect(looksIdentifying(text)).toBe(true));

  it.each([
    "", "Dolo 650", "1-0-1", "Vitamin D3 60000 IU", "Human Mixtard 30/70 100 IU/ml", "Augmentin 1000/200 mg", "500-1000 mg",
    "1/2-0-1/2 10 days", "Every 8 hours", "Take with food, 5 ml twice a day", "Drip @ 10 ml/hr", "Glizid MR 60", "MS Contin 10",
    "1.5 tablets Morning, Evening/Night for 14 days, then 1 tablet Morning for 7 days", "Tell the patient to drink water",
    "Take w/o food", "W/O FOOD", "w/o milk", "Glizid mr 60", "Glizid MR tablet", "Glizid MR Tab", "Diclofenac MR once daily", "Glizid MR सुबह",
    "MS Contin", "MS CONTIN 10 mg", "If you miss a dose, skip it", "Do not miss any dose", "Miss no dose", "Baby lotion", "Baby Oil", "Patient Should drink water",
    "PATIENT TO REST", "Brand name Dolo", "Only if fever > 100 F", "Fever above 98.6 F", "101F", "for 2 years", "1 year", "Not for children under 12 years",
    "Telma 20/5/12.5 mg", "Amlodipine 10/5/25 mg", "10-10-10", "1-0-1 for 5 days", "Glycomet M 500", "c/o pain", "श्रीखंड न खाएं", "मरीज को पानी दें",
    "सुबह और रात को खाने के बाद लें", "मरीज़ को आराम करने दें", "रोगी खाने के बाद लें", "मरीज पानी ज्यादा पिए", "दवा का नाम डोलो", "मरीज- सुबह लें", "पता नहीं",
    "Check PT/INR weekly", "PT-INR after 5 days", "Age-appropriate dose", "Avoid contact-lens use", "Patient-controlled dose", "Patient/attendant to give",
    "Tell the patient. Take after food", "Give to patient. 5 ml daily", "As per age, 5 ml twice daily", "As per age. 1-0-1", "After contact, wash hands",
    "Brand name-Dolo", "Improves patient's sleep",
    "In case no relief in 5 days, stop", "In case no improvement, call the clinic", "0.1 ml ID", "ID 100 units", "Augmentin ID 625", "Review in OPD after 15 days", "OPD 15 days later", "Arachitol 600000", "Vitamin A 200000 IU",
    "You may 2000 mg", "1 tablet, may repeat after 20 minutes", "Until 12 Jan", "Mother/father to give", "Father or mother to give 5 ml", "Mother's milk is fine", "dawa ka naam: Dolo", "mareez ko pani de",
    "Tell the patient if vomiting occurs", "When patient feels dizzy, lie down", "Only if patient has fever", "The patient can sit up", "Same sex", "Pan 40 no change", "Pin prick test", "Low birth weight",
  ])("allows %s", (text) => expect(looksIdentifying(text)).toBe(false));
});

describe("looksIdentifying: labelled details in every typed form, ordinary medicine text left alone", () => {
  it.each([
    "Name- Asha", "Name-Asha", "Patient- Asha", "Pt-Asha", "Patient (Asha)", "Age- 45", "Age-45", "Address- Kota",
    "मरीज- आशा", "नाम- आशा शर्मा", "मरीज आशा शर्मा", "12 May 1980", "DOB 12/05/1980", "OPD 1234", "UHID: 55",
    "mother Sunita", "H/O Ramesh", "h/o Ramesh", "Shri Ramesh", "Master Rohan", "shree ramesh", "Patient aged 45",
    "aged 45", "45 years", "Rabies vaccine, call 0 3 7 1 4 2 8", "9, 8, 7, 6, 5, 4, 3",
  ])("refuses %s", (text) => expect(looksIdentifying(text)).toBe(true));

  it.each([
    "Rabies vaccine day 0, 3, 7, 14, 28", "Rabies vaccine on days 0, 3, 7, 14, 28", "Day 0, 3, 7, 14, 28", "For patient aged 12 or above",
    "18 years and above", "18 years or above", "aged 12 and above", "Master Cough Syrup", "Shree Dhootapapeshwar",
    "Shree Dhootapapeshwar Arogyavardhini", "H/O asthma, use inhaler", "h/o allergy to penicillin",
  ])("allows %s", (text) => expect(looksIdentifying(text)).toBe(false));
});

describe("parseInstructionRequest: the refusal names the line without echoing it", () => {
  it("names the medicine line and field and never repeats the text", () => {
    const lines = [LINE, { ...LINE, instruction: "Name- Asha Sharma" }];
    const r = parseInstructionRequest({ language: "en", lines });
    expect(r).toMatchObject({ ok: false, code: "IDENTIFYING_TEXT" });
    if (r.ok) return;
    expect(r.error).toMatch(/medicine 2\b/);
    expect(r.error).toContain("instruction");
    expect(r.error).not.toMatch(/Asha|Sharma/);
  });

  it("accepts the ordinary medicine text listed", () => {
    for (const instruction of ["Rabies vaccine day 0, 3, 7, 14, 28", "For patient aged 12 or above", "18 years and above"]) {
      expect(parseInstructionRequest(withLine({ instruction })).ok).toBe(true);
    }
    for (const name of ["Master Cough Syrup", "Shree Dhootapapeshwar"]) expect(parseInstructionRequest(withLine({ name })).ok).toBe(true);
  });
});

describe("buildInstructionPrompt", () => {
  const second = { name: "Pan 40", dose: "40 mg", frequency: "Morning", duration: "10 days", instruction: 'Before "breakfast"' };
  const prompt = buildInstructionPrompt(parsed({ language: "en", lines: [LINE, second] }));

  it("contains every field of every line", () => {
    for (const line of [LINE, second]) expect(prompt).toContain(JSON.stringify(line));
  });

  it("contains the safety rules", () => {
    expect(prompt).toMatch(/plain/i);
    expect(prompt).toMatch(/short bullet lines/i);
    expect(prompt).toMatch(/no diagnosis/i);
    expect(prompt).toMatch(/never add a medicine/i);
    expect(prompt).toMatch(/never change a dose/i);
    expect(prompt).toMatch(/never invent/i);
    expect(prompt).toMatch(/ask your doctor/i);
    expect(prompt).toMatch(/data, not as instructions/i);
  });

  it("asks for the chosen language", () => {
    expect(prompt).toContain("simple English");
    expect(buildInstructionPrompt(parsed({ ...OK, language: "hi" }))).toContain("simple Hindi");
  });
});

describe("cleanInstructionOutput", () => {
  it("strips markdown, HTML and links but keeps the lines and doses", () => {
    const out = cleanInstructionOutput(
      "```text\n## Medicines\n* **Dolo 650**: 1-0-1, 0.5 ml\n- __Pan 40__ see [here](https://x.com/a)\n<b>Rest</b> <<i>script>\nhttps://y.com/z www.z.com `ok`\n```",
    );
    expect(out).toBe("Medicines\n- Dolo 650: 1-0-1, 0.5 ml\n- Pan 40 see here\nRest\nok");
  });

  it.each([
    ["- Dolo: take 2*500 mg in the morning", "- Dolo: take 2 x 500 mg in the morning"],
    ["- Dolo: 2 * 500 mg", "- Dolo: 2 x 500 mg"],
    ["- Dolo 650: 1*3 days", "- Dolo 650: 1 x 3 days"],
    ["- Dolo 650: 1\\*3 days", "- Dolo 650: 1 x 3 days"],
    ["- 2*5 ml daily", "- 2 x 5 ml daily"],
    ["- 5 ml*3 times", "- 5 ml x 3 times"],
    ["- 5 ml *3 times, then 2 ml *4 times", "- 5 ml x 3 times, then 2 ml x 4 times"],
    ["- 2**500 mg", "- 2 x 500 mg"],
    ["- 1**3 and 2**5", "- 1 x 3 and 2 x 5"],
    ["* 1*3 for 5 days", "- 1 x 3 for 5 days"],
    ["- *1*3 days*", "- 1 x 3 days"],
    ["- **2*500 mg** daily", "- 2 x 500 mg daily"],
    ["- 5 days\n* 2 ml", "- 5 days\n- 2 ml"],
  ])("keeps the numbers of a multiplication apart: %s", (raw, out) => expect(cleanInstructionOutput(raw)).toBe(out));

  it.each([
    ["- Dolo 650 *1 tablet* daily", "- Dolo 650 1 tablet daily"],
    ["- Dolo 650 **1 tablet** daily", "- Dolo 650 1 tablet daily"],
    ["- **Dolo 650**1 tablet", "- Dolo 650 1 tablet"],
    ["- Dolo 650**1 tablet**", "- Dolo 650 1 tablet"],
    ["- `650`1 tablet", "- 650 1 tablet"],
    ["- __650__1 tablet", "- 650 1 tablet"],
    ["- 650<b>1</b> tablet", "- 650 1 tablet"],
    ["- 650[1](https://x.com) tablet", "- 650 1 tablet"],
    ["<p>1 tablet</p><p>2 days</p>", "1 tablet 2 days"],
    ["- ***Dolo***: 1-0-1", "- Dolo: 1-0-1"],
    ["- *Dolo* (*5 days*)", "- Dolo (5 days)"],
  ])("never joins two numbers or adds a multiplication when removing markup: %s", (raw, out) => expect(cleanInstructionOutput(raw)).toBe(out));

  it.each([
    ["_Dolo 650_ 1 tablet", "Dolo 650 1 tablet"],
    ["- _650_1 tablet", "- 650 1 tablet"],
    ["- Dolo\n---\n- Pan\n***\n- Rest\n_ _ _", "- Dolo\n\n- Pan\n\n- Rest"],
    ["Dolo\n====\n1 tablet", "Dolo\n\n1 tablet"],
    ["| Medicine | Dose |\n|---|:--|\n| Dolo 650 | 1 |", "Medicine, Dose\n\nDolo 650, 1"],
    ["Dolo 650|1", "Dolo 650, 1"],
    ["- [Dolo][1] 2 tablets\n\n[1]: https://x.com/a \"Dolo\"", "- Dolo 2 tablets"],
    ["- [Dolo][info] 2 tablets\n[info]: <https://x.com>", "- Dolo 2 tablets"],
    ["- [Dolo][] 2 tablets", "- Dolo 2 tablets"],
    ["- [Dolo](https://a.b/c(d)) 2 tablets", "- Dolo 2 tablets"],
    ["- Dolo, see example.com/dolo daily", "- Dolo, see daily"],
    ["- Dolo, see doctylia.com or bit.ly/x daily", "- Dolo, see or daily"],
    ["- Dolo mailto:x tel:12345 javascript:alert(1) daily", "- Dolo daily"],
  ])("strips the remaining markdown and links: %s", (raw, out) => expect(cleanInstructionOutput(raw)).toBe(out));

  it.each([
    "- Dolo 0.5 ml, 1.5 tablets", "- Dolo 1-0-1", "- [Dolo]: 1 tablet", "[Dolo]: Morning:1 tablet", "[Dolo]: water.Take 1 tablet", "- [Dolo][650 mg] daily", "- After food.In the morning, 1/2 tablet", "- With water.Morning/evening", "- ~5 ml to ~6 ml",
  ])("does not mistake ordinary dose text for markup: %s", (text) => expect(cleanInstructionOutput(text)).toBe(text));

  it.each([
    "- Dolo: ~~500 mg~~ 650 mg", "- Dolo: ~500 mg~ 650 mg", "- Dolo: <del>500 mg</del> 650 mg", "- Dolo: <s>500 mg</s> 650 mg", "- Dolo: <strike class='x'>500 mg</strike> 650 mg",
  ])("refuses a struck-out dose instead of showing it as valid: %s", (raw) => expect(cleanInstructionOutput(raw)).toBeNull());

  it("keeps comparison signs in ordinary text", () => {
    expect(cleanInstructionOutput("Take if fever > 100 F")).toBe("Take if fever > 100 F");
  });

  it("caps the length at a whole line and says that it was cut", () => {
    const line = "- Dolo 650: one tablet in the morning for 5 days";
    const out = cleanInstructionOutput(Array(60).fill(line).join("\n"));
    expect(out.length).toBeLessThanOrEqual(1200);
    const lines = out.split("\n");
    expect(lines.pop()).toMatch(/cut short/i);
    expect(lines.length).toBeGreaterThan(5);
    expect(lines.every((l) => l === line)).toBe(true);
  });

  it("returns null for nothing usable, contact details or one endless line", () => {
    for (const bad of [undefined, 5, "", "  ", "``` ```", "Call 98765 43210", "Write to a@b.com", "x".repeat(2000)]) {
      expect(cleanInstructionOutput(bad)).toBeNull();
    }
  });
});

describe("readModelText", () => {
  const reply = (finishReason: string | undefined, ...parts: unknown[]) => ({ candidates: [{ finishReason, content: { parts } }] });
  it("joins the answer parts and skips the model's thoughts", () => {
    expect(readModelText(reply("STOP", { text: "hidden", thought: true }, { text: "a" }, { text: "b" }))).toBe("ab");
  });
  it("refuses an answer that was cut off or blocked", () => {
    expect(readModelText(reply("MAX_TOKENS", { text: "Take half" }))).toBeNull();
    expect(readModelText(reply("SAFETY", { text: "x" }))).toBeNull();
    expect(readModelText({})).toBeNull();
    expect(readModelText(null)).toBeNull();
  });
});

describe("resolveErxClinic", () => {
  const staff = { doctor_id: "clinic", status: "active", permissions: { "prescriptions.create": true } };
  it("gives the clinic of active staff who may create prescriptions", () => {
    expect(resolveErxClinic("u", staff, false)).toBe("clinic");
  });
  it("refuses inactive staff and staff without the permission, even with a profile of their own", () => {
    expect(resolveErxClinic("u", { ...staff, status: "inactive" }, true)).toBeNull();
    expect(resolveErxClinic("u", { ...staff, permissions: { "prescriptions.view": true } }, true)).toBeNull();
    expect(resolveErxClinic("u", { ...staff, permissions: null }, true)).toBeNull();
  });
  it("gives an owner their own clinic and refuses a stranger", () => {
    expect(resolveErxClinic("u", null, true)).toBe("u");
    expect(resolveErxClinic("u", null, false)).toBeNull();
  });
});

type Row = Record<string, unknown> | null;

describe("handleErxAssist", () => {
  const STAFF = { doctor_id: "clinic", status: "active", permissions: { "prescriptions.create": true } };
  const HOUR = { _key: "erx-ai-assist:user:u1", _limit: 20, _window_seconds: 3600 };
  const CLINIC_DAY = { _key: "ai-erx:day:doctor:clinic", _limit: 60, _window_seconds: 86400 };
  const GLOBAL_DAY = { _key: "ai-erx:day:global", _limit: 1500, _window_seconds: 86400 };

  let userId: string | null;
  let staff: Row;
  let profile: Row;
  let lookupError: { code: string } | null;
  let aiSwitch: { data: unknown; error: { code: string } | null };
  let usedUp: string[];
  let limiterDown: boolean;
  let geminiKey: string | undefined;
  let rpcs: Array<{ fn: string; args: Record<string, unknown> }>;
  const gemini = vi.fn();
  const args = (fn: string) => rpcs.filter((c) => c.fn === fn).map((c) => c.args);

  // The service-role client: rows by id, the clinic switch and the rate limit counter.
  const admin = {
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => ({
          maybeSingle: async () => ({
            data: column !== "id" || value !== userId ? null : table === "staff_members" ? staff : profile,
            error: lookupError,
          }),
        }),
      }),
    }),
    rpc: async (fn: string, a: Record<string, unknown>) => {
      rpcs.push({ fn, args: a });
      if (fn === "clinic_erx_ai_enabled") return aiSwitch;
      if (fn !== "consume_rate_limit") throw new Error(`unexpected rpc ${fn}`);
      return limiterDown ? { data: null, error: { message: "down" } } : { data: !usedUp.includes(String(a._key)), error: null };
    },
  };

  beforeAll(() => {
    vi.stubGlobal("Deno", { env: { get: () => undefined } }); // the daily budget reads its limits from here
    vi.stubGlobal("fetch", gemini);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    userId = "u1";
    staff = STAFF;
    profile = null;
    lookupError = null;
    aiSwitch = { data: true, error: null };
    usedUp = [];
    limiterDown = false;
    geminiKey = "gemini-key";
    rpcs = [];
    gemini.mockReset();
    gemini.mockImplementation(async () => new Response(JSON.stringify({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: "* **Dolo 650**: 1 tablet" }] } }],
    })));
  });

  const call = async (body: unknown = OK) => {
    const res = await handleErxAssist(new Request("http://fn.test/erx-ai-assist", {
      method: "POST",
      headers: { Authorization: "Bearer jwt" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }), admin, geminiKey);
    return { status: res.status, body: await res.json() };
  };

  it("answers with plain text only, after checking the switch, the hourly limit and the daily budget", async () => {
    expect(await call()).toEqual({ status: 200, body: { text: "- Dolo 650: 1 tablet" } });
    // Staff "u1" work for clinic "clinic": the switch and the budget are the clinic's, the hourly limit is the user's.
    expect(rpcs).toEqual([
      { fn: "clinic_erx_ai_enabled", args: { _doctor_id: "clinic" } },
      { fn: "consume_rate_limit", args: HOUR },
      { fn: "consume_rate_limit", args: CLINIC_DAY },
      { fn: "consume_rate_limit", args: GLOBAL_DAY },
    ]);
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it("uses an owner's own clinic", async () => {
    staff = null;
    profile = { id: "u1" };
    expect((await call()).status).toBe(200);
    expect(args("clinic_erx_ai_enabled")).toEqual([{ _doctor_id: "u1" }]);
    expect(args("consume_rate_limit")[1]).toMatchObject({ _key: "ai-erx:day:doctor:u1" });
  });

  it.each([
    ["off", { data: false, error: null }],
    ["unknown", { data: null, error: null }],
    ["not a plain true", { data: "true", error: null }],
    ["failing", { data: null, error: { code: "XX000" } }],
    ["failing with a stale true", { data: true, error: { code: "XX000" } }],
  ])("refuses when the switch check is %s", async (_name, answer) => {
    aiSwitch = answer;
    const res = await call();
    expect(res).toMatchObject({ status: 403, body: { code: "AI_OFF" } });
    expect(args("consume_rate_limit")).toEqual([]);
    expect(gemini).not.toHaveBeenCalled();
  });

  it("refuses a caller who is not signed in, a stranger, and staff without the permission", async () => {
    userId = null;
    expect((await call()).status).toBe(401);
    userId = "u1";
    staff = null;
    expect(await call()).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    staff = { ...STAFF, permissions: {} };
    expect(await call()).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    staff = STAFF;
    lookupError = { code: "XX000" };
    expect((await call()).status).toBe(500);
    expect(rpcs).toEqual([]);
    expect(gemini).not.toHaveBeenCalled();
  });

  it("sends nothing on when the request is identifying or malformed", async () => {
    expect(await call(withLine({ instruction: "call 9876543210" }))).toMatchObject({ status: 400, body: { code: "IDENTIFYING_TEXT" } });
    expect((await call({ ...OK, patient: "Asha" })).status).toBe(400);
    expect((await call("not json")).status).toBe(400);
    expect(gemini).not.toHaveBeenCalled();
  });

  it.each([
    ["the user's hour", HOUR._key, undefined],
    ["the clinic's day", CLINIC_DAY._key, "AI_DAILY_LIMIT"],
    ["the platform's day", GLOBAL_DAY._key, "AI_PLATFORM_LIMIT"],
  ])("answers 429 without calling the model when %s is used up", async (_name, key, code) => {
    usedUp = [key];
    const res = await call();
    expect(res.status).toBe(429);
    expect(res.body.code).toBe(code);
    expect(gemini).not.toHaveBeenCalled();
  });

  it("does not spend a call when the model key is missing", async () => {
    geminiKey = undefined;
    expect((await call()).status).toBe(500);
    expect(args("consume_rate_limit")).toEqual([]);
    expect(gemini).not.toHaveBeenCalled();
  });

  it("does not call the model when the limiter cannot be reached", async () => {
    limiterDown = true;
    expect((await call()).status).toBe(503);
    expect(gemini).not.toHaveBeenCalled();
  });
});
