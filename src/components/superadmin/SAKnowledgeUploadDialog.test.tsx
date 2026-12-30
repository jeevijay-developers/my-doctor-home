import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({ kbRpc: vi.fn().mockResolvedValue(null), listTerms: vi.fn().mockResolvedValue([]), getRecommendationsByIds: vi.fn() }));
vi.mock("@/lib/rx/kbAdmin", () => ({ ...api, todayIst: () => "2026-12-30" }));
vi.mock("read-excel-file/browser", () => ({
  default: vi.fn().mockResolvedValue([
    { sheet: "Read first", data: [["Reviewer name:", "Dr Test"], ["Date of review:", "05/12/2026"]] },
    { sheet: "Medicines", data: [["Condition (WHO name)", "Medicine", "Forms in the WHO list", "WHO limits", "Approve / Reject", "India schedule", "Row ID"], ["Condition X", "medicine a", null, null, "Approve", "H", "r1"]] },
    { sheet: "Condition names", data: [["Condition (WHO name)", "Keep this condition? (Yes / No)", "Other names you would type, separated by commas"]] },
  ]),
}));

import SAKnowledgeUploadDialog from "./SAKnowledgeUploadDialog";

describe("upload review sheet", () => {
  it("previews first, writes only on Apply and leaves rows off by default", async () => {
    api.getRecommendationsByIds.mockResolvedValue([{ id: "r1", condition_id: "c1", medicine: "medicine a", formulations: null, restrictions: null,
      is_active: true, enabled: false, reviewed_on: null, reviewer_schedule: "h", version: 1, kb_conditions: { label: "Condition X" } }]);
    const onChanged = vi.fn();
    render(<SAKnowledgeUploadDialog onClose={() => {}} onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText("Review sheet"), { target: { files: [new File(["x"], "r.xlsx")] } });
    expect(await screen.findByText(/1 to approve/)).toBeInTheDocument();
    expect(api.kbRpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("status")).toHaveTextContent("1 approved, 0 rejected, 0 names approved, 0 failed.");
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.kbRpc.mock.calls.map((c) => c[0])).toEqual(["kb_approve_recommendation"]);
  });
});
