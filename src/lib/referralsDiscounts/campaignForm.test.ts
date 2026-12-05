import { describe, expect, it } from "vitest";
import {
  campaignPreview, campaignToForm, emptyCampaignForm, formatDiscountValue, isoToIstLocal, istLocalToIso,
  rejectReasonText, validateCampaignForm, validateSettingInput, previewFromForm,
} from "./campaignForm";

const base = () => ({ ...emptyCampaignForm(new Date("2026-12-04T10:00:00Z")), name: "Winter", code: "winter20", value: "20" });

describe("IST conversion", () => {
  it("reads typed times as India time", () => {
    expect(istLocalToIso("2026-12-31T23:59")).toBe("2026-12-31T18:29:00.000Z");
  });
  it("round-trips", () => {
    expect(isoToIstLocal("2026-12-31T18:29:00.000Z")).toBe("2026-12-31T23:59");
  });
  it("rejects garbage", () => {
    expect(istLocalToIso("")).toBeNull();
    expect(istLocalToIso("2026-13-45T10:00")).toBeNull();
  });
});

describe("validateCampaignForm", () => {
  it("accepts a coupon and upper-cases the code", () => {
    const r = validateCampaignForm(base());
    expect("data" in r && r.data.code).toBe("WINTER20");
    expect("data" in r && r.data.per_doctor_limit).toBe(1);
    expect("data" in r && r.data.max_redemptions).toBeNull();
  });
  it("coupon needs a valid code, auto sale drops it", () => {
    expect("errors" in validateCampaignForm({ ...base(), code: "a!" })).toBe(true);
    expect("errors" in validateCampaignForm({ ...base(), code: "ABC12" })).toBe(true);
    expect("data" in validateCampaignForm({ ...base(), code: "ABC123" })).toBe(true);
    const r = validateCampaignForm({ ...base(), kind: "auto", code: "x", banner: "Sale!" });
    expect("data" in r && r.data.code).toBeNull();
    expect("data" in r && r.data.banner_text).toBe("Sale!");
  });
  it("banner only for automatic sales, max 140", () => {
    const long = "x".repeat(141);
    expect("errors" in validateCampaignForm({ ...base(), kind: "auto", banner: long })).toBe(true);
    const r = validateCampaignForm({ ...base(), banner: "ignored" });
    expect("data" in r && r.data.banner_text).toBeNull();
  });
  it("limits percent to 100 and requires positive value", () => {
    expect("errors" in validateCampaignForm({ ...base(), value: "101" })).toBe(true);
    expect("errors" in validateCampaignForm({ ...base(), value: "0" })).toBe(true);
    expect("data" in validateCampaignForm({ ...base(), discountType: "fixed", value: "500" })).toBe(true);
  });
  it("needs tiers, periods and an end after the start", () => {
    expect("errors" in validateCampaignForm({ ...base(), tiers: [] })).toBe(true);
    expect("errors" in validateCampaignForm({ ...base(), periods: [] })).toBe(true);
    const f = base();
    expect("errors" in validateCampaignForm({ ...f, endsAt: f.startsAt })).toBe(true);
  });
  it("blank limits mean unlimited; bad numbers are refused", () => {
    const r = validateCampaignForm({ ...base(), perDoctorLimit: "" });
    expect("data" in r && r.data.per_doctor_limit).toBeNull();
    expect("errors" in validateCampaignForm({ ...base(), maxRedemptions: "0" })).toBe(true);
    expect("errors" in validateCampaignForm({ ...base(), maxRedemptions: "1.5" })).toBe(true);
  });
});

describe("previews", () => {
  it("formats values", () => {
    expect(formatDiscountValue("percent", 20)).toBe("20%");
    expect(formatDiscountValue("fixed", 500)).toBe("₹500");
  });
  it("describes a campaign", () => {
    expect(campaignPreview({ discount_type: "percent", value: 20, tiers: ["pro"], periods: ["monthly", "annual"], ends_at: "2026-01-31T10:00:00Z" }))
      .toBe("20% off Pro monthly and annual until 31 Jan");
    expect(campaignPreview({ discount_type: "fixed", value: 500, tiers: ["pro", "premium"], periods: ["annual"], ends_at: null }))
      .toBe("₹500 off Pro and Premium annual");
  });
  it("is null while the form is incomplete", () => {
    expect(previewFromForm({ ...base(), value: "" })).toBeNull();
    expect(previewFromForm(base())).toBe("20% off Pro and Premium monthly and annual");
  });
  it("campaignToForm inverts the form", () => {
    const f = campaignToForm({
      id: "1", name: "N", kind: "coupon", code: "ABC", discount_type: "percent", value: 10, tiers: ["pro"], periods: ["annual"],
      starts_at: "2026-12-01T00:00:00Z", ends_at: null, max_redemptions: null, per_doctor_limit: null, new_doctors_only: true,
      banner_text: null, active: true, created_at: "2026-12-01T00:00:00Z",
    });
    expect(f.perDoctorLimit).toBe("");
    expect(f.startsAt).toBe("2026-12-01T05:30");
  });
});

describe("settings + reasons", () => {
  it("validates ranges like the SQL", () => {
    expect(validateSettingInput("referral_reward_percent", "90")).toBeNull();
    expect(validateSettingInput("referral_reward_percent", "91")).not.toBeNull();
    expect(validateSettingInput("referral_referee_percent", "0")).toBeNull();
    expect(validateSettingInput("referral_referee_percent", "50")).toBeNull();
    expect(validateSettingInput("referral_referee_percent", "51")).not.toBeNull();
    expect(validateSettingInput("referral_reward_expiry_days", "6")).not.toBeNull();
    expect(validateSettingInput("discount_min_charge", "1")).toBeNull();
    expect(validateSettingInput("discount_min_charge", "1.5")).not.toBeNull();
  });
  it("explains reject reasons in plain words", () => {
    expect(rejectReasonText("cap_reached")).toMatch(/limit/);
    expect(rejectReasonText("something_new")).toBe("something new");
    expect(rejectReasonText(null)).toBe("");
  });
});
