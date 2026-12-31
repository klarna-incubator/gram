import log4js from "log4js";
import { config } from "../../config/index.js";
import { linkToModel } from "../../util/links.js";
import { DataAccessLayer } from "../dal.js";
import Model from "../models/Model.js";
import System from "../systems/System.js";
import { NotificationVariables } from "./NotificationInput.js";

const log = log4js.getLogger("notifications");

function missingTeamEmailWarning(ownerName: string): string {
  return `
---

⚠️ Warning: team email for ${ownerName} is not set. Several features rely on this to reach out to your team.
Please set your team's email address so notifications can reach the right people.

---
`;
}

function missingTeamEmail(
  owner: any,
  modelId: string | undefined
): string | null {
  if (!owner.email || owner.email === "UNDEFINED") {
    log.warn(
      `Templating a notification for modelId: ${modelId}, but email for owner ${owner.name} is not set or undefined (value: ${owner.email})`
    );
    return missingTeamEmailWarning(owner.name);
  }
  return null;
}

/**
 * The deployment's configured support contact (config.contact), shaped as an
 * email recipient. Used to loop in whoever administers this Gram installation on
 * notifications, and as the fallback identity when the assigned reviewer IS that
 * contact. Returns undefined if no contact is configured, so templates can
 * render without it.
 */
export function getSupportContact():
  | { name: string; email?: string }
  | undefined {
  if (!config.contact) {
    return undefined;
  }
  return {
    name: config.contact.name,
    email: config.contact.email,
  };
}

async function resolveModelOwner(
  dal: DataAccessLayer,
  model: Model,
  system: Partial<System> | null
): Promise<{ name: string; email: string }> {
  if (system?.owners && system.owners?.length > 0) {
    const team = await dal.teamHandler.getTeam({}, system.owners[0].id);
    if (team && team.email) {
      return {
        name: team.name || "Model Owner",
        email: team.email,
      };
    }
  }
  const employee = await dal.userHandler.lookupUser({}, model.createdBy);
  return {
    name: employee?.name || "Model Owner",
    email: model.createdBy,
  };
}

/**
 * Resolves the channel-agnostic domain data (model, owner, system, contact)
 * shared by notifications that concern a threat model. Callers resolve this
 * before queuing; there is no per-key template registry indirecting through it.
 */
export async function buildModelNotificationVariables(
  dal: DataAccessLayer,
  model: Model
): Promise<NotificationVariables> {
  let system: Partial<System> | null = null;

  if (model.systemId) {
    system = await dal.systemProvider.getSystem({}, model.systemId);
  }

  const owner = await resolveModelOwner(dal, model, system);
  const contact = getSupportContact();

  return {
    owner,
    contact,
    system,
    model: {
      modelId: model.id,
      link: linkToModel(model.id!),
      name: `${system ? system.displayName + " - " : ""}${model.version}`,
    },
    missingTeamEmail: missingTeamEmail(owner, model.id),
  };
}
