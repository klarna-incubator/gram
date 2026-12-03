import { jest } from "@jest/globals";
import { EventEmitter } from "node:events";
import { attachRoomNotifications, roomRegistry } from "./rooms.js";

function fakeDal() {
  const names = [
    "validationEngine",
    "controlService",
    "threatService",
    "mitigationService",
    "reviewService",
    "suggestionService",
    "linkService",
    "documentService",
    "flowService",
    "resourceMatchingService",
  ];
  return Object.fromEntries(names.map((n) => [n, new EventEmitter()])) as any;
}

describe("attachRoomNotifications: attachments", () => {
  afterEach(() => roomRegistry.clear());

  it("tells the model's room to refetch attachments, once, with metadata only", () => {
    const dal = fakeDal();
    attachRoomNotifications(dal);
    const tell = jest.fn();
    roomRegistry.set("model-1", { tellClientsToRefetch: tell } as any);

    dal.documentService.emit("updated-for", { modelId: "model-1" });

    expect(tell).toHaveBeenCalledTimes(1);
    expect(tell).toHaveBeenCalledWith("attachments", { modelId: "model-1" });
  });

  it("does not notify other models' rooms", () => {
    const dal = fakeDal();
    attachRoomNotifications(dal);
    const other = jest.fn();
    roomRegistry.set("model-2", { tellClientsToRefetch: other } as any);

    dal.documentService.emit("updated-for", { modelId: "model-1" });

    expect(other).not.toHaveBeenCalled();
  });

  it("keeps the links notification path separate", () => {
    const dal = fakeDal();
    attachRoomNotifications(dal);
    const tell = jest.fn();
    roomRegistry.set("model-1", { tellClientsToRefetch: tell } as any);

    dal.linkService.emit("updated-for", {
      modelId: "model-1",
      objectType: "model",
      objectId: "model-1",
    });

    expect(tell).toHaveBeenCalledTimes(1);
    expect(tell).toHaveBeenCalledWith("links", {
      objectType: "model",
      objectId: "model-1",
    });
  });
});
