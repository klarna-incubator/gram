import IdentityProviderRegistry from "@gram/core/dist/auth/IdentityProviderRegistry.js";
import request from "supertest";
import { createTestApp } from "../../../../test-util/app.js";

describe("token.start", () => {
  let app: any;
  let redirectUrl: string | null;

  beforeAll(async () => {
    ({ app } = await createTestApp());
    IdentityProviderRegistry.set("start-test", {
      key: "start-test",
      params: async () => ({ key: "start-test" }),
      getIdentity: async () => ({ status: "error", message: "unused" }),
      startLogin: async () => redirectUrl,
    });
  });

  afterAll(() => {
    IdentityProviderRegistry.delete("start-test");
  });

  const start = (provider: string) =>
    request(app).post(`/api/v1/auth/start?provider=${provider}`);

  it("should return the provider's redirect URL", async () => {
    redirectUrl = "https://sso.example/login";
    const res = await start("start-test");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ redirectUrl });
  });

  it("should return 502 when the login cannot be started", async () => {
    redirectUrl = null;
    expect((await start("start-test")).status).toBe(502);
  });

  it("should return 400 on an unknown provider", async () => {
    expect((await start("nope")).status).toBe(400);
  });
});
