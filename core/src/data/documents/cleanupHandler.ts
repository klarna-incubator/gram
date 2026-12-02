import log4js from "log4js";
import { DocumentDataService } from "./DocumentDataService.js";

const log = log4js.getLogger("documentCleanup");

export interface DocumentCleanupHandle {
  /** Stop the timer; call on shutdown. */
  stop(): void;
}

/**
 * Run one cleanup sweep, catching and logging failures so a bad sweep never
 * crashes the process. Logs counts and duration, never document text.
 */
export async function runDocumentCleanup(service: DocumentDataService) {
  const started = Date.now();
  try {
    const result = await service.cleanup();
    const durationMs = Date.now() - started;
    if (result.skipped) {
      log.info(`Document cleanup skipped: another sweep is running`);
    } else {
      log.info(
        `Document cleanup done in ${durationMs}ms: ${result.attachmentsPurged} attachment(s), ${result.documentsPurged} document(s) purged`
      );
    }
    return result;
  } catch (err) {
    log.error(`Document cleanup failed after ${Date.now() - started}ms`, err);
    return undefined;
  }
}

/**
 * Start the scheduled cleanup. A no-op handle is returned when cleanup is
 * disabled by configuration (e.g. for rollback).
 */
export function startDocumentCleanup(
  service: DocumentDataService
): DocumentCleanupHandle {
  const { cleanupEnabled, cleanupIntervalMs, retentionDays, cleanupBatchSize } =
    service.config;
  if (!cleanupEnabled) {
    log.info("Document cleanup is disabled by configuration");
    return { stop() {} };
  }

  log.info(
    `Document cleanup scheduled every ${cleanupIntervalMs}ms (retention ${retentionDays} days, batch ${cleanupBatchSize})`
  );
  const timer = setInterval(
    () => void runDocumentCleanup(service),
    cleanupIntervalMs
  );
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
