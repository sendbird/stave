export const BRIDGE_BULK_COMMAND = "stave:bridge-bulk-command";
export interface BridgeBulkCommand { operation: "stop" | "archive" | "read"; repositoryPath?: string }
let pending: BridgeBulkCommand | null = null;
export function requestBridgeBulkCommand(command: BridgeBulkCommand) {
  pending = command;
  window.dispatchEvent(new Event(BRIDGE_BULK_COMMAND));
}
export function takeBridgeBulkCommand() { const command = pending; pending = null; return command; }
