import { afterEach, expect, spyOn, test } from "bun:test";
import { changeTaskReadState, taskReadAction } from "@/components/session/TaskReadIndicator";
import { toast } from "@/lib/notifications/toast";

const originalWindow = globalThis.window;
afterEach(() => { Object.assign(globalThis, { window: originalWindow }); });

test("the read menu offers only the action that applies", () => {
  expect(taskReadAction(true)).toEqual({ label: "Mark as read", read: true });
  expect(taskReadAction(false)).toEqual({ label: "Mark as unread", read: false });
});

test("a read state that could not be saved is reported as an error", async () => {
  // A desktop bridge without the read-state write: the save fails.
  Object.assign(globalThis, { window: { api: { persistence: {} }, localStorage: { getItem: () => null, setItem: () => {} } } });
  const error = spyOn(toast, "error").mockImplementation(() => "toast-id" as never);
  const neutral = spyOn(toast, "message");
  await changeTaskReadState("ws", "task", true);
  expect(error).toHaveBeenCalledWith("Could not save the read state. Try again.");
  expect(neutral).not.toHaveBeenCalled();
  error.mockRestore();
  neutral.mockRestore();
});
