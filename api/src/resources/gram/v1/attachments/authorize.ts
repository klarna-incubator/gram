import { Permission } from "@gram/core/dist/auth/authorization.js";
import { Request } from "express";

/**
 * Authorize a document mutation. ManageDocument is required, not Write: it is
 * withdrawn from non-admins on approved models while admins keep it.
 *
 * Returns a callback for the service to run again under the model row lock,
 * so approval state is evaluated against state that cannot change meanwhile.
 */
export async function authorizeMutation(req: Request, modelId: string) {
  await req.authz.hasPermissionsForModelId(modelId, Permission.ManageDocument);
  return () =>
    req.authz.hasPermissionsForModelId(modelId, Permission.ManageDocument);
}
