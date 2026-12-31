import { emailProviderTemplates } from "./index.js";

describe("model-created email template", () => {
  const variables = {
    owner: { name: "Frontend Team", email: "frontend@localhost" },
    contact: { name: "Security Team", email: "security@localhost" },
    system: { id: "web", displayName: "Website" },
    model: {
      modelId: "0da2f2ba-7f97-47d9-a2f1-8be214e01b11",
      name: "Website - 2026-12-30",
      link: "http://localhost:4726/model/0da2f2ba-7f97-47d9-a2f1-8be214e01b11",
    },
    missingTeamEmail: null,
  };

  it("sends to the owner with the support contact in cc", () => {
    const rendered = emailProviderTemplates["model-created"](variables, {});
    if (!rendered || "kind" in rendered) {
      throw new Error("expected a sendable template");
    }
    expect(rendered.recipients).toEqual([variables.owner]);
    expect(rendered.cc).toEqual([variables.contact]);
    expect(rendered.subject).toBe("Website - 2026-12-30 threat model created");
    expect(rendered.body).toContain("Hi Frontend Team!");
    expect(rendered.body).toContain(variables.model.link);
  });

  it("includes the missing team email warning when present", () => {
    const rendered = emailProviderTemplates["model-created"](
      { ...variables, missingTeamEmail: "warning text" },
      {}
    );
    if (!rendered || "kind" in rendered) {
      throw new Error("expected a sendable template");
    }
    expect(rendered.body).toContain("warning text");
  });
});
