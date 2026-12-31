import { config } from "../../config/index.js";
import { DataAccessLayer } from "../dal.js";
import { NotificationVariables } from "../notifications/NotificationInput.js";
import {
  buildModelNotificationVariables,
  getSupportContact,
} from "../notifications/notificationVariables.js";
import { Review } from "./Review.js";

/**
 * Resolves the channel-agnostic domain data (review, model, owner, reviewer,
 * requester, contact, playbook link, etc.) shared by every review-lifecycle
 * notification, regardless of which channel(s) ultimately deliver it. Callers
 * (ReviewDataService, KlarnaCronJob) call this directly, right before queuing -
 * this resolution isn't deployment-configurable, so there's no per-key template
 * registry indirecting through it.
 */
export async function buildReviewNotificationVariables(
  dal: DataAccessLayer,
  review: Review
): Promise<NotificationVariables> {
  const model = await dal.modelService.getById(review.modelId);
  if (model === null) {
    throw new Error(
      `Review object has invalid model id: ${review.modelId}. This should not be possible as all reviews are bound to a model. Help?`
    );
  }

  const contact = getSupportContact();

  const [modelVariables, reviewer, requester, fallbackReviewer] =
    await Promise.all([
      buildModelNotificationVariables(dal, model),
      // Lookup Reviewer
      (async () => {
        // Handle the special case where the configured support contact is assigned
        // as the reviewer directly.
        if (contact?.email && review.reviewedBy === contact.email) {
          return contact;
        }
        const reviewer = await dal.userHandler.lookupUser(
          {},
          review.reviewedBy
        );
        return {
          email: review.reviewedBy,
          name: reviewer?.name || "Reviewer",
        };
      })(),
      // Lookup Requester
      (async () => {
        const requester = await dal.userHandler.lookupUser(
          {},
          review.requestedBy
        );
        return {
          email: review.requestedBy,
          name: requester?.name || "Requester",
        };
      })(),
      dal.reviewerHandler.getFallbackReviewer({}),
    ]);

  return {
    ...modelVariables,
    reviewer,
    requester,
    fallbackReviewer,
    review: {
      note: review.note,
      approvedAt: new Date().toLocaleDateString(),
      updatedAt: new Date().toLocaleDateString(),
      meetingRequestedAt: review.meetingRequestedAt?.toLocaleDateString(),
    },
    playbookLink: config.notifications.playbookUrl,
    sessionBookingUrl: config.notifications.sessionBookingUrl,
    reassignAfterDays: config.notifications.reviewReminders?.reassignAfterDays,
  };
}

/**
 * Resolves the previously-assigned reviewer's identity for events (declined,
 * reviewer-changed) that need to reference who the review used to belong to.
 */
export async function lookupPreviousReviewer(
  dal: DataAccessLayer,
  previousReviewer: string | undefined
): Promise<{ name: string; email?: string }> {
  const lookup = previousReviewer
    ? await dal.reviewerHandler.lookupReviewer({}, previousReviewer)
    : null;
  return {
    name: lookup?.name || "unknown",
    email: lookup?.mail,
  };
}
