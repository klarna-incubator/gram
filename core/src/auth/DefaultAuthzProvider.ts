import { DataAccessLayer } from "../data/dal.js";
import Model from "../data/models/Model.js";
import { RequestContext } from "../data/providers/RequestContext.js";
import { ReviewStatus } from "../data/reviews/Review.js";
import { systemProvider } from "../data/systems/systems.js";
import { AuthzProvider } from "./AuthzProvider.js";
import { AllPermissions, Permission } from "./authorization.js";
import { Role } from "./models/Role.js";
import { UserToken } from "./models/UserToken.js";

export class DefaultAuthzProvider implements AuthzProvider {
  constructor(protected dal: DataAccessLayer) {}

  async getPermissionsForSystem(
    ctx: RequestContext,
    systemId: string,
    user: UserToken
  ): Promise<Permission[]> {
    if (user.roles.length === 0) return [];

    const permissions: Set<Permission> = new Set();

    /**
     * Admins have full permission
     */
    if (user.roles.find((r) => r === Role.Admin)) {
      AllPermissions.forEach((p) => permissions.add(p));
      return [...permissions];
    }

    /**
     * Reviewers may review any model
     */
    if (user.roles.find((r) => r === Role.Reviewer)) {
      /**
       * TODO: give write permission only if reviewer is assigned to the model.
       */
      [
        Permission.Read,
        Permission.Write,
        Permission.Review,
        Permission.ExportActionItems,
        Permission.ManageLink,
        Permission.ManageDocument,
      ].forEach((p) => permissions.add(p));
    }

    /**
     * Regular users may read any model
     */
    if (user.roles.find((r) => r === Role.User)) {
      permissions.add(Permission.Read);
    }

    /**
     * System owners, determined by team, may modify the model
     */
    const system = await systemProvider.getSystem(ctx, systemId);
    if (user.teams.find((t) => system?.owners?.find((o) => o.id === t.id))) {
      [
        Permission.Write,
        Permission.Delete,
        Permission.ExportActionItems,
        Permission.ManageLink,
        Permission.ManageDocument,
      ].forEach((p) => permissions.add(p));
    }

    return [...permissions];
  }

  async getPermissionsForStandaloneModel(
    ctx: RequestContext,
    model: Model,
    user: UserToken
  ): Promise<Permission[]> {
    const review = await this.dal.reviewService.getByModelId(model.id!);

    if (model.systemId) {
      let systemPermissions = await this.getPermissionsForSystem(
        ctx,
        model.systemId,
        user
      );

      if (review?.status === ReviewStatus.Approved) {
        const isAdmin = user.roles.some((r) => r === Role.Admin);
        systemPermissions = systemPermissions.filter(
          (p) =>
            p !== Permission.Write &&
            (isAdmin || p !== Permission.ManageDocument)
        );
      }
      return systemPermissions;
    }

    if (user.roles.length === 0) return [];

    const permissions: Set<Permission> = new Set();

    if (user.roles.find((r) => r === Role.Admin)) {
      AllPermissions.forEach((p) => permissions.add(p));
    }

    /**
     * Standalone models are mainly used for training. To avoid authz issues here we allow most things
     * by most users. Ideally here there should be some sharing system.
     */
    if (user.roles.find((r) => r === Role.Reviewer)) {
      [
        Permission.Read,
        Permission.Review,
        Permission.Write,
        Permission.ManageLink,
        Permission.ManageDocument,
      ].forEach((p) => permissions.add(p));
    }

    if (user.roles.find((r) => r === Role.User)) {
      [
        Permission.Read,
        Permission.Write,
        Permission.ManageLink,
        Permission.ManageDocument,
      ].forEach((p) => permissions.add(p));
    }

    if (model.createdBy === user.sub) {
      [
        Permission.Read,
        Permission.Write,
        Permission.Delete,
        Permission.ManageLink,
        Permission.ManageDocument,
      ].forEach((p) => permissions.add(p));
    }

    if (review?.status === ReviewStatus.Approved) {
      permissions.delete(Permission.Write);
      // Only admins may insert or modify documents on an approved model.
      if (!user.roles.some((r) => r === Role.Admin)) {
        permissions.delete(Permission.ManageDocument);
      }
    }

    return [...permissions];
  }

  async getRolesForUser(sub: string): Promise<Role[]> {
    return [Role.User];
  }

  key = "default";
}
