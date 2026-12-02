import { initConfig } from "@gram/config";
initConfig(); // Must do this before loading config
import { configureLogging } from "@gram/core/dist/logger/index.js";
configureLogging();

import http from "http";
import { createApp } from "./app.js";
import { createControlApp } from "./controlApp.js";
import { bootstrap } from "@gram/core/dist/bootstrap.js";
import log4js from "log4js";
import {
  notificationHandler,
  NotificationHandlerConfig,
} from "@gram/core/dist/notifications/handler.js";
import { attachRealtime } from "./realtimeTransport/index.js";
import { config } from "@gram/core/dist/config/index.js";
import { version } from "./util/version.js";
import { startDocumentCleanup } from "@gram/core/dist/data/documents/cleanupHandler.js";

const log = log4js.getLogger("api");

// Catch and log unhandled errors
const handleUnhandledError = (err: Error) => {
  log.fatal("unhandled error occured", err);
};
process.on("unhandledRejection", handleUnhandledError);
process.on("uncaughtException", handleUnhandledError);

const listen = async () => {
  log.info(`Starting gram@${version}`);
  const dal = await bootstrap();

  // Create Express Apps
  const app = await createApp(dal);
  const controlApp = createControlApp(dal);

  // Bootstrap packs with custom functionality / addons

  // Set up HTTP servers and start listening
  const appPort = config.appPort;
  const appServer = http.createServer(app);
  // Attach the configured real-time transport
  attachRealtime(appServer, dal);
  appServer.listen(appPort);
  log.info(`appServer - listening to ${appPort}`);

  const controlPort = config.controlPort;
  const controlServer = http.createServer(controlApp);
  controlServer.listen(controlPort);
  log.info(`controlServer - listening to ${controlPort}`);

  setInterval(() => dal.validationEngine.cache.expire(), 10 * 60 * 1000);

  const intervals: Partial<NotificationHandlerConfig> =
    config.notifications.intervals ?? {};

  // Set up notification handler (polls notifications and routes them to the appropriate provider)
  notificationHandler(
    dal.notificationService,
    dal.notificationProviders,
    intervals
  );

  // Purge expired removed documents on a schedule (unref'd timer, so it never
  // holds the process open on shutdown).
  startDocumentCleanup(dal.documentService);
};

listen();
