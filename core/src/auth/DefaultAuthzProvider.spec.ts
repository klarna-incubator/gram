import { jest } from "@jest/globals";
import { DefaultAuthzProvider } from "./DefaultAuthzProvider.js";
import { AllPermissions, Permission } from "./authorization.js";
import { Role } from "./models/Role.js";
import { ReviewStatus } from "../data/reviews/Review.js";
import Model from "../data/models/Model.js";
import { UserToken } from "./models/UserToken.js";
import { systemProvider } from "../data/systems/systems.js";

function user(roles: Role[], sub = "someone"): UserToken {
  return { sub, roles, teams: [] } as unknown as UserToken;
}

function providerWith(status?: ReviewStatus) {
  const dal: any = {
    reviewService: {
      getByModelId: async () => (status ? { status } : undefined),
    },
  };
  return new DefaultAuthzProvider(dal);
}

function model(systemId?: string, createdBy = "owner") {
  const m = new Model(systemId as any, "v1", createdBy);
  m.id = "m1";
  return m;
}

describe("ManageDocument permission", () => {
  it("is part of AllPermissions", () => {
    expect(AllPermissions).toContain(Permission.ManageDocument);
  });

  describe("standalone model", () => {
    it.each([
      ["user", [Role.User]],
      ["reviewer", [Role.Reviewer]],
      ["admin", [Role.Admin, Role.User]],
    ])(
      "grants it to a %s wherever ManageLink is granted",
      async (_n, roles) => {
        const perms = await providerWith().getPermissionsForStandaloneModel(
          {} as any,
          model(),
          user(roles as Role[])
        );
        expect(perms).toContain(Permission.ManageLink);
        expect(perms).toContain(Permission.ManageDocument);
      }
    );

    it("grants it to the creator", async () => {
      const perms = await providerWith().getPermissionsForStandaloneModel(
        {} as any,
        model(undefined, "creator"),
        user([Role.User], "creator")
      );
      expect(perms).toContain(Permission.ManageDocument);
    });

    it("does not grant it to read-only users", async () => {
      const perms = await providerWith().getPermissionsForStandaloneModel(
        {} as any,
        model(),
        user([])
      );
      expect(perms).not.toContain(Permission.ManageDocument);
    });

    it("withdraws it from non-admins on approved models, keeping ManageLink", async () => {
      const p = providerWith(ReviewStatus.Approved);
      for (const roles of [[Role.User], [Role.Reviewer]]) {
        const perms = await p.getPermissionsForStandaloneModel(
          {} as any,
          model(),
          user(roles)
        );
        expect(perms).not.toContain(Permission.ManageDocument);
        expect(perms).not.toContain(Permission.Write);
        expect(perms).toContain(Permission.ManageLink);
        expect(perms).toContain(Permission.Read);
      }
      const creator = await p.getPermissionsForStandaloneModel(
        {} as any,
        model(undefined, "creator"),
        user([Role.User], "creator")
      );
      expect(creator).not.toContain(Permission.ManageDocument);
    });

    it("keeps it for admins on approved models, while Write is withdrawn", async () => {
      const perms = await providerWith(
        ReviewStatus.Approved
      ).getPermissionsForStandaloneModel(
        {} as any,
        model(),
        user([Role.Admin])
      );
      expect(perms).toContain(Permission.ManageDocument);
      expect(perms).not.toContain(Permission.Write);
    });
  });

  describe("system-associated model", () => {
    function withSystemPerms(
      status: ReviewStatus | undefined,
      perms: Permission[]
    ) {
      const p = providerWith(status);
      jest.spyOn(p, "getPermissionsForSystem").mockResolvedValue([...perms]);
      return p;
    }
    const ownerPerms = [
      Permission.Read,
      Permission.Write,
      Permission.ManageLink,
      Permission.ManageDocument,
    ];

    it("passes system permissions through when not approved", async () => {
      const perms = await withSystemPerms(
        ReviewStatus.Requested,
        ownerPerms
      ).getPermissionsForStandaloneModel(
        {} as any,
        model("sys"),
        user([Role.User])
      );
      expect(perms).toContain(Permission.ManageDocument);
      expect(perms).toContain(Permission.Write);
    });

    it("withdraws ManageDocument from non-admins on approved models", async () => {
      const perms = await withSystemPerms(
        ReviewStatus.Approved,
        ownerPerms
      ).getPermissionsForStandaloneModel(
        {} as any,
        model("sys"),
        user([Role.User])
      );
      expect(perms).not.toContain(Permission.ManageDocument);
      expect(perms).not.toContain(Permission.Write);
      expect(perms).toContain(Permission.ManageLink);
    });

    it("keeps ManageDocument for admins on approved models", async () => {
      const perms = await withSystemPerms(
        ReviewStatus.Approved,
        AllPermissions
      ).getPermissionsForStandaloneModel(
        {} as any,
        model("sys"),
        user([Role.Admin])
      );
      expect(perms).toContain(Permission.ManageDocument);
      expect(perms).not.toContain(Permission.Write);
    });
  });

  it("grants it to reviewers and admins for a system", async () => {
    jest.spyOn(systemProvider, "getSystem").mockResolvedValue(null);
    const p = providerWith();
    const reviewer = await p.getPermissionsForSystem(
      {} as any,
      "sys",
      user([Role.Reviewer])
    );
    expect(reviewer).toContain(Permission.ManageDocument);
    const admin = await p.getPermissionsForSystem(
      {} as any,
      "sys",
      user([Role.Admin])
    );
    expect(admin).toContain(Permission.ManageDocument);
    const plain = await p.getPermissionsForSystem(
      {} as any,
      "sys",
      user([Role.User])
    );
    expect(plain).not.toContain(Permission.ManageDocument);
  });
});
