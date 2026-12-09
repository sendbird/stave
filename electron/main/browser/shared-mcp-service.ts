import { app, safeStorage } from "electron";
import path from "node:path";
import { SharedMcpVault } from "./shared-mcp-vault";

let vault: SharedMcpVault | undefined;

export function getSharedMcpVault() {
  return vault ??= new SharedMcpVault(path.join(app.getPath("userData"), "shared-mcp.v1.json"), {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    isInsecureBackend: () => process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text",
    encryptString: (value) => safeStorage.encryptString(value),
    decryptString: (value) => safeStorage.decryptString(value),
  });
}
