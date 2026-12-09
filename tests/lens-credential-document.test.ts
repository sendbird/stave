import { describe, expect, mock, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { LensCredentialVault, type LensCredentialSecret } from "../electron/main/browser/lens-credential-vault";

mock.module("electron", () => ({
  app: { getPath: () => "." },
  safeStorage: {},
}));

const { fillLensCredentialForWebContents } = await import("../electron/main/browser/lens-credential-service");

const account: LensCredentialSecret = {
  id: "fixture",
  hosts: ["example.test"],
  matchedHost: "example.test",
  username: "fixture-user",
  password: "fixture-value",
  autoFill: true,
  createdAt: "",
  updatedAt: "",
};

function createGuest() {
  const frame = {
    url: "https://example.test/login",
    detached: false,
    isDestroyed: () => false,
    executeJavaScript: mock(async () => ({ filledUsername: true, filledPassword: true, submitted: true })),
  };
  const webContents = Object.assign(new EventEmitter(), {
    mainFrame: frame,
    getURL: () => frame.url,
    isDestroyed: () => false,
  });
  return { frame, webContents, guest: webContents as unknown as Electron.WebContents };
}

describe("saved Lens account document binding", () => {
  test("uses the frame that requested the account and cleans up the listener", async () => {
    const { frame, webContents, guest } = createGuest();
    const lookup = spyOn(LensCredentialVault.prototype, "findForUrl").mockResolvedValue(account);
    try {
      expect(await fillLensCredentialForWebContents(guest, { submit: true })).toMatchObject({
        ok: true, host: "example.test", submitted: true,
      });
      expect(frame.executeJavaScript).toHaveBeenCalledTimes(1);
      expect(webContents.listenerCount("did-start-navigation")).toBe(0);
    } finally {
      lookup.mockRestore();
    }
  });

  test("cancels a pending fill when the same address starts loading a new document", async () => {
    const { frame, webContents, guest } = createGuest();
    let finishLookup: (value: LensCredentialSecret) => void = () => {};
    const lookup = spyOn(LensCredentialVault.prototype, "findForUrl").mockImplementation(
      () => new Promise((resolve) => { finishLookup = resolve; }),
    );
    try {
      const pending = fillLensCredentialForWebContents(guest, { submit: true });
      webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false }, frame.url, false, true);
      finishLookup(account);
      expect(await pending).toMatchObject({ ok: false });
      expect(frame.executeJavaScript).not.toHaveBeenCalled();
      expect(webContents.listenerCount("did-start-navigation")).toBe(0);
    } finally {
      lookup.mockRestore();
    }
  });
});
