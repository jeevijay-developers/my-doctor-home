import { describe, expect, it } from "vitest";
import { servicesForDoctor } from "./practitionerPage";

const svc = (id: string, type = "clinic") => ({ id, type });

describe("servicesForDoctor", () => {
  const services = [svc("s1"), svc("s2"), svc("s3", "online")];
  it("no mapping rows at all: every service is offered", () => {
    expect(servicesForDoctor(services, [], "pa", true).map((s) => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(servicesForDoctor(services, null, "pa", true)).toHaveLength(3);
  });
  it("a service with rows is offered only by the doctors named; one without rows by everyone", () => {
    const maps = [{ service_id: "s1", practitioner_id: "pb" }, { service_id: "s2", practitioner_id: "pa" }];
    expect(servicesForDoctor(services, maps, "pa", true).map((s) => s.id)).toEqual(["s2", "s3"]);
    expect(servicesForDoctor(services, maps, "pb", true).map((s) => s.id)).toEqual(["s1", "s3"]);
  });
  it("hides online-only services the plan cannot sell", () => {
    expect(servicesForDoctor(services, [], "pa", false).map((s) => s.id)).toEqual(["s1", "s2"]);
  });
  it("is empty when every service is mapped to other doctors", () => {
    const maps = [{ service_id: "s1", practitioner_id: "pb" }, { service_id: "s2", practitioner_id: "pb" }];
    expect(servicesForDoctor([svc("s1"), svc("s2")], maps, "pa", true)).toEqual([]);
  });
  it("tolerates missing lists", () => {
    expect(servicesForDoctor(undefined, undefined, "pa", true)).toEqual([]);
  });
});
