# Attachments

Stave lets you attach files, images and other tasks to a chat message, so the model can work from the exact local context instead of guessing from a short text description.

If you switch tasks or workspaces while pasted files or images are loading, they finish attaching to the original task draft while it remains available in this window. Return to that task to check the attachments before sending.

## When To Use Attachments

- The task depends on a specific file the model cannot infer from the prompt.
- You want to ask about a screenshot, design mock, or error image.
- You want to share logs, configs, or fixtures that are easier to read as a file than paste inline.
- You want another task's investigation or plan to inform this message.

For general repository-wide rules, use [Repository Instructions](repository-instructions.md) instead of pasting a file into every prompt.

## Quick Start

1. Open the task you want to send a message in.
2. Click the paperclip button in the prompt composer to open the file picker, or drag files from your desktop or file manager onto the composer. While they are over it, the input card shows a dashed outline and **Drop to attach**; the drop attaches them the same way a paste does, and no composer control moves.
3. For images, paste them directly from your clipboard with `Cmd/Ctrl+V`, or drop them on the composer.
4. Review the chips and thumbnails above the composer, then send the turn.

## Attach A File From Your Workspace

1. In the prompt composer, click the paperclip.
2. The OS file dialog opens inside your current workspace.
3. Pick one or more files.
4. The files appear as removable chips above the composer.
5. Send the turn. Stave reads each file, tags its language, and forwards the content with your message.

You can remove a file before sending by clicking the `x` on the chip.

## Attach An Image

- Copy an image from your browser, screenshot tool, or clipboard.
- Focus the prompt composer and press `Cmd/Ctrl+V`.
- A thumbnail appears above the composer. Click the thumbnail to open a full-size preview.
- Remove an image with the `x` on its thumbnail.

You can paste more than one image into the same message. Each one is attached as a separate image.

## Browse Sent Attachments

Select an attached image or a numbered screenshot under a reply. The viewer
includes images in the currently loaded conversation in message order. Use
the arrow buttons or Left and Right to browse, Home and End to jump, and
**Download image** to save the image on screen. Escape returns to the original
thumbnail. Numbers under replies are local to each reply. The viewer counter
is the position across the loaded messages. Close and reopen it after loading
older messages to include them.

On macOS the viewer title and tools share the window controls’ row. In a narrow
window or at increased page zoom they move below the controls. Full screen
reclaims the space used by those controls.

Expand a text file in the sent message and choose **Download file** for the
text shown there. **Open in editor** opens the current workspace file. A
path-only or excluded attachment has no sent file contents to download.

## Paste A Long Log Or Text

In the desktop app, pasting at least five lines or 800 characters creates a
numbered chip in the task composer. The draft keeps the full text for sending
as part of the message. Backspace removes the whole block. After an app restart,
the draft shows the full text again.

In a workspace, open the chip's menu and choose **Attach as file** to save the
original text as a `.txt` file. Use Tab and Enter to open the menu from the
keyboard. The attachment shows up to three preview lines and the file size.
The agent receives the preview and workspace path and can read the complete
file. Choose **Keep as text** on the attachment to return it to the draft as a
numbered chip.

Wait for the file to finish saving or loading before sending. If saving fails,
the draft keeps the text chip. If reading fails, the file stays attached.

## Attach Another Task As Context

Hand a finished investigation, plan or review from one task to another without
copying its answer by hand.

1. In the prompt composer, type `@` and part of the task's title, such as
   `@login`. The **Tasks** group lists this workspace's tasks, most recent
   first (the current task, archived tasks and subagent tasks are left out).
2. Choose the task, or press Enter or Tab while it is highlighted. The typed
   `@login` leaves the prompt and the task appears as a chip below it:
   `Task / Research the login flow · Latest reply`.
3. To bring a task from another workspace, drag its row from the sidebar onto
   the composer. The composer shows a dashed outline while it accepts the drop.
4. Choose the scope on the chip to switch what is sent:
   - **Latest reply** (default): the task's last answer, usually its
     conclusion.
   - **Recent conversation**: its latest exchanges, both your messages and the
     replies, oldest first.
5. Send. The sent message shows the same chip; the provider receives the
   task's text as retrieved context for this message only.

If an included reply is still streaming, its draft chip shows **Partial reply**.
Sending now includes the text available at dispatch, labelled as partial rather
than a final answer in the context the agent receives. The draft label disappears
when the reply finishes; previously sent chips do not describe later reply state.

Up to five tasks can be attached to one message. A long reply is clipped in
the middle so its opening and its conclusion both arrive. A task with no reply
yet is named as empty instead of being skipped, and the agent is told not to
search the filesystem for it.

Writing `stave task id: <id>` in the prompt still works for tasks in the
current workspace that are already loaded.

A [review task](review-tasks.md) is a subagent, so `@` does not list it.
When it finishes, select **Attach** on its line above the composer instead. The
chip works like any other task chip with **Latest reply** selected.

### What Is Included

- Stave reads the attached task when the message is dispatched. A queued
  message therefore uses the source task's content at send time, rather than
  a frozen copy from when you attached it.
- **Latest reply** includes up to 6,000 characters from the most recent
  non-empty assistant reply. **Recent conversation** selects up to 16
  non-empty messages with a 12,000-character text budget; it is not the full
  conversation.
- If the source task is not loaded, Stave reads its newest stored page of up
  to 40 messages. It does not load the entire task history.
- Task attachments carry conversation text, not the original files, image
  bytes, tool outputs or native provider reasoning. Attach a needed file or
  image separately.
- The chip on a sent message identifies the source and scope; it is not a
  saved preview of the exact text delivered. The text is supplied as background
  for that turn, and the chip itself is excluded from later provider history.

Remove a task with the chip's `x` before sending. Attaching it does not start,
resume or modify the source task. Select a chip's title, in the composer or on
a sent message, to open the attached task.

## Mixed Paste

If your clipboard contains image data and file references at the same time, Stave splits them:

- Image bytes become image attachments.
- File references become workspace-file attachments.
- Short plain text stays in the composer. Long plain text becomes a file chip in clipboard order alongside image thumbnails.

## How Each File Was Sent

A sent message's file list labels every file with text, an icon and a reason
tooltip, not color alone:

- **Content included**: the file's text went into the request.
- **Image included**: a PNG, JPEG, GIF or WebP image went to the model as an
  image. Claude sends these as image blocks; Codex sends them as local images
  when the selected model takes image input (its `model/list` entry), the same
  check the Codex runtime makes.
- **Path only**: the file was too large, not text, an image the model or
  provider takes no image input for, or a pasted preview, so the agent reads it
  from the workspace by path. Cursor and Kiro images keep this label, because
  those agents report image support only when the turn starts; OpenCode sends
  no native images.
- **Excluded from send**: the file no longer existed when the message was sent.
  Excluded files are listed even when nothing else is.

Files you attach as task context, Agent first runs and scheduled sends carry no
labels. Messages sent before this change have none either.

## Tips

- Keep attachments focused. One or two targeted files usually beats a dozen vaguely related ones.
- Prefer the paperclip file picker when you want the exact workspace-relative path preserved in the conversation.
- Prefer paste for screenshots, error modals, and design previews.
- If you do not see an image thumbnail after paste, make sure your clipboard actually contains image data and not just text.

## Troubleshooting

### Paste Did Nothing

- Symptom: nothing appears after `Cmd/Ctrl+V`.
- Cause: your focus may be outside the prompt composer, or the clipboard has no supported content.
- Fix: click inside the composer, then paste again. If the source was a screenshot tool, retake the screenshot so the clipboard contains image bytes.

### The File Picker Does Not Open

- Symptom: clicking the paperclip does nothing.
- Cause: you are running Stave in a browser-only mode instead of the desktop app.
- Fix: use a packaged desktop build. The file picker needs the desktop runtime.

### I Want To Drop A Folder

- Symptom: dropping a folder onto the composer does not attach its contents.
- Cause: a drop attaches files the way a paste does, and attachments are file-scoped, not folder-scoped. A composer that cannot take attachments (a disabled one) shows no drop outline.
- Fix: drop or pick the files you want (open the folder in Explorer first if needed) and attach them individually.

## Related Docs

- [Review Tasks](review-tasks.md)
- [Integrated Terminal](integrated-terminal.md)
- [Repository Instructions](repository-instructions.md)
- [Runtime Safety Controls](provider-sandbox-and-approval.md)
