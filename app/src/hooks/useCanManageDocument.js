import { PERMISSIONS } from "../components/model/constants";
import { useHasModelPermissions } from "./useHasModelPermissions";

/**
 * Returns true if the user can add, edit, remove or restore documents on the
 * current model. On approved models the server only grants this to admins.
 */
export function useCanManageDocument() {
  return useHasModelPermissions(PERMISSIONS.MANAGE_DOCUMENT);
}
