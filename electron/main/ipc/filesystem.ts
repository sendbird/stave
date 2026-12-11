import { dialog, ipcMain, shell } from "electron";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  ArchiveWorkspacePlansArgsSchema,
  RestoreWorkspacePlansArgsSchema,
  FilesystemCreateDirectoryArgsSchema,
  FilesystemCreateFileArgsSchema,
  FilesystemDeleteDirectoryArgsSchema,
  FilesystemDeleteFileArgsSchema,
  FilesystemDirectoryArgsSchema,
  FilesystemFileArgsSchema,
  FilesystemImportAttachmentsArgsSchema,
  FilesystemPickFilesArgsSchema,
  FilesystemRootArgsSchema,
  FilesystemWriteFileArgsSchema,
  OpenExternalArgsSchema,
  OpenPathArgsSchema,
} from "./schemas";
import {
  archiveWorkspacePlanFiles,
  restoreArchivedWorkspacePlanFiles,
} from "../../shared/workspace-plan-archive";
import { readFilePreviewRange } from "../utils/file-preview-range";
import { openExternalWithFallback } from "../utils/external-url";
import {
  ATTACHMENT_IMPORT_DIRECTORY,
  ATTACHMENT_IMPORT_MAX_BYTES,
  importAttachmentFiles,
} from "../utils/attachment-import";
import { PASTED_TEXT_FILE_NAME } from "../../../src/lib/fs/pasted-text";
import {
  WORKSPACE_IMAGE_PREVIEW_MAX_BYTES,
  workspaceTextFilePreviewMaxBytes,
  formatFileSize,
} from "../../../src/lib/fs/file-preview-limits";
import {
  DirectoryNotFoundError,
  DirectoryUnreadableError,
  listDirectoryEntries,
  listFilesRecursive,
  mimeTypeFromFilePath,
  resolveRootDirectoryPath,
  resolveRootFilePath,
  revisionFromStat,
  writeFileWithExpectedRevision,
} from "../utils/filesystem";
import { registerFilesystemSearchHandlers } from "./filesystem-search-ipc";
import { listWorkspaceScratch } from "../utils/workspace-scratch";
import { isKnownWorkspaceRoot } from "../workspace-roots";

const FilesystemReadPreviewRangeArgsSchema = FilesystemFileArgsSchema.extend({
  offset: z.number().int().nonnegative(),
  length: z.number().int().nonnegative(),
  revision: z.string().max(256).optional(),
});

/** `fs:list-scratch`: the workspace root whose `.stave/scratch` folder is listed. */
const FilesystemListScratchArgsSchema = FilesystemRootArgsSchema;

const FilesystemReadFileArgsSchema = FilesystemFileArgsSchema.extend({
  pastedText: z.literal(true).optional(),
});

async function statIfExists(targetPath: string) {
  try {
    return await fs.stat(targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export function registerFilesystemHandlers(
  deps: {
    /** Whether a renderer-supplied root is a registered workspace folder. */
    isKnownWorkspaceRoot?: (rootPath: string) => Promise<boolean>;
  } = {},
) {
  const isKnownRoot = deps.isKnownWorkspaceRoot ?? isKnownWorkspaceRoot;
  ipcMain.handle("fs:pick-root", async () => {
    const selected = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });
    if (selected.canceled || selected.filePaths.length === 0) {
      return { ok: false, files: [], stderr: "No folder selected." };
    }
    const rootPath = selected.filePaths[0];
    if (!rootPath) {
      return { ok: false, files: [], stderr: "No folder selected." };
    }
    try {
      const files = await listFilesRecursive({ rootPath });
      return { ok: true, rootPath, rootName: path.basename(rootPath), files };
    } catch (error) {
      return { ok: false, files: [], stderr: String(error) };
    }
  });

  ipcMain.handle("fs:pick-directory", async () => {
    const selected = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });
    if (selected.canceled || selected.filePaths.length === 0) {
      return { ok: false as const, stderr: "No folder selected." };
    }
    const directoryPath = selected.filePaths[0];
    if (!directoryPath) {
      return { ok: false as const, stderr: "No folder selected." };
    }
    return { ok: true as const, directoryPath };
  });

  ipcMain.handle("fs:import-attachments", async (_event, args: unknown) => {
    const parsed = FilesystemImportAttachmentsArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false as const,
        filePaths: [],
        failures: [],
        stderr: "Invalid attachment import request.",
      };
    }
    try {
      const result = await importAttachmentFiles(parsed.data);
      return { ok: true as const, ...result };
    } catch (error) {
      return { ok: false as const, filePaths: [], failures: [], stderr: String(error) };
    }
  });

  ipcMain.handle("fs:pick-files", async (_event, args: unknown) => {
    const parsed = FilesystemPickFilesArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        filePaths: [],
        stderr: "Invalid file picker request.",
      };
    }
    try {
      const rootPath = path.resolve(parsed.data.rootPath);
      const selected = await dialog.showOpenDialog({
        defaultPath: rootPath,
        properties: ["openFile", "multiSelections"],
      });
      if (selected.canceled || selected.filePaths.length === 0) {
        return {
          ok: false as const,
          filePaths: [],
          stderr: "No file selected.",
        };
      }
      // Files outside the workspace are copied in, so any file the dialog offers can be attached.
      const result = await importAttachmentFiles({
        rootPath,
        entries: selected.filePaths.map((absolutePath) => ({ absolutePath })),
      });
      return { ok: true as const, ...result };
    } catch (error) {
      return { ok: false as const, filePaths: [], stderr: String(error) };
    }
  });

  ipcMain.handle(
    "fs:resolve-path",
    async (_event, args: { inputPath: string }) => {
      try {
        let resolved = (args.inputPath ?? "").trim();
        if (!resolved) {
          return { ok: false, stderr: "Empty path." };
        }
        // Expand ~ to home directory.
        if (resolved === "~" || resolved.startsWith("~/")) {
          resolved = path.join(os.homedir(), resolved.slice(1));
        }
        resolved = path.resolve(resolved);
        const stat = await fs.stat(resolved);
        if (!stat.isDirectory()) {
          return { ok: false, stderr: "Path is not a directory." };
        }
        const files = await listFilesRecursive({ rootPath: resolved });
        return {
          ok: true,
          rootPath: resolved,
          rootName: path.basename(resolved),
          files,
        };
      } catch (error) {
        return { ok: false, stderr: String(error) };
      }
    },
  );

  ipcMain.handle("shell:open-external", async (_event, args: unknown) => {
    const parsed = OpenExternalArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid external URL request." };
    }
    return openExternalWithFallback({ url: parsed.data.url });
  });

  ipcMain.handle("shell:show-in-finder", async (_event, args: unknown) => {
    const parsed = OpenPathArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid path request." };
    }
    try {
      shell.showItemInFolder(parsed.data.path);
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, stderr: String(error) };
    }
  });

  ipcMain.handle("shell:open-in-vscode", async (_event, args: unknown) => {
    const parsed = OpenPathArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid path request." };
    }
    return new Promise<{ ok: boolean; stderr?: string }>((resolve) => {
      const child = spawn("code", [parsed.data.path], {
        detached: true,
        stdio: "ignore",
        shell: process.platform === "win32",
      });
      child.once("error", (error) =>
        resolve({ ok: false, stderr: String(error) }),
      );
      child.once("spawn", () => {
        child.unref();
        resolve({ ok: true });
      });
    });
  });

  ipcMain.handle("shell:open-in-ghostty", async (_event, args: unknown) => {
    const parsed = OpenPathArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid path request." };
    }
    const targetPath = parsed.data.path;
    if (process.platform === "darwin") {
      return new Promise<{ ok: boolean; stderr?: string }>((resolve) => {
        const child = spawn("open", ["-a", "Ghostty", targetPath], {
          detached: true,
          stdio: "ignore",
        });
        child.once("error", (error) =>
          resolve({ ok: false, stderr: String(error) }),
        );
        child.once("spawn", () => {
          child.unref();
          resolve({ ok: true });
        });
      });
    }
    // Non-macOS: try launching ghostty directly
    return new Promise<{ ok: boolean; stderr?: string }>((resolve) => {
      const child = spawn("ghostty", [], {
        detached: true,
        stdio: "ignore",
        cwd: targetPath,
      });
      child.once("error", (error) =>
        resolve({ ok: false, stderr: String(error) }),
      );
      child.once("spawn", () => {
        child.unref();
        resolve({ ok: true });
      });
    });
  });

  ipcMain.handle("shell:open-in-terminal", async (_event, args: unknown) => {
    const parsed = OpenPathArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid path request." };
    }
    const targetPath = parsed.data.path;
    if (process.platform === "darwin") {
      // Terminal.app is always present on macOS — no fallback chain needed.
      return new Promise<{ ok: boolean; stderr?: string }>((resolve) => {
        const child = spawn("open", ["-a", "Terminal", targetPath], {
          detached: true,
          stdio: "ignore",
        });
        child.once("error", (error) =>
          resolve({ ok: false, stderr: String(error) }),
        );
        child.once("spawn", () => {
          child.unref();
          resolve({ ok: true });
        });
      });
    }
    if (process.platform === "win32") {
      return new Promise<{ ok: boolean; stderr?: string }>((resolve) => {
        const child = spawn(
          "cmd.exe",
          ["/c", "start", "cmd.exe", "/k", `cd /d "${targetPath}"`],
          {
            detached: true,
            stdio: "ignore",
            shell: false,
          },
        );
        child.once("error", (error) =>
          resolve({ ok: false, stderr: String(error) }),
        );
        child.once("spawn", () => {
          child.unref();
          resolve({ ok: true });
        });
      });
    }
    // Linux
    const launchers: Array<{ command: string; commandArgs: string[] }> = [
      { command: "xterm", commandArgs: [] },
      {
        command: "gnome-terminal",
        commandArgs: [`--working-directory=${targetPath}`],
      },
      {
        command: "xfce4-terminal",
        commandArgs: [`--working-directory=${targetPath}`],
      },
    ];
    let lastError = "Failed to open terminal.";
    for (const launcher of launchers) {
      const result = await new Promise<{ ok: boolean; stderr?: string }>(
        (resolve) => {
          const child = spawn(launcher.command, launcher.commandArgs, {
            detached: true,
            stdio: "ignore",
          });
          child.once("error", (error) =>
            resolve({ ok: false, stderr: String(error) }),
          );
          child.once("spawn", () => {
            child.unref();
            resolve({ ok: true });
          });
        },
      );
      if (result.ok) return { ok: true as const };
      lastError = result.stderr ?? lastError;
    }
    return { ok: false as const, stderr: lastError };
  });

  ipcMain.handle("fs:list-files", async (_event, args: unknown) => {
    const parsed = FilesystemRootArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, files: [], stderr: "Invalid file listing request." };
    }
    try {
      const files = await listFilesRecursive({
        rootPath: parsed.data.rootPath,
      });
      return { ok: true, files };
    } catch (error) {
      return { ok: false, files: [], stderr: String(error) };
    }
  });

  // Lists `<workspace>/.stave/scratch` only, and only for a workspace Stave
  // has registered: the renderer polls it while the Scratch panel is open.
  ipcMain.handle("fs:list-scratch", async (_event, args: unknown) => {
    const parsed = FilesystemListScratchArgsSchema.safeParse(args);
    if (!parsed.success || !path.isAbsolute(parsed.data.rootPath)) {
      return { ok: false as const, stderr: "Invalid scratch listing request." };
    }
    try {
      if (!(await isKnownRoot(parsed.data.rootPath))) {
        return { ok: false as const, stderr: "Not a known workspace folder." };
      }
      return { ok: true as const, ...(await listWorkspaceScratch(parsed.data.rootPath)) };
    } catch (error) {
      return { ok: false as const, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:list-directory", async (_event, args: unknown) => {
    const parsed = FilesystemDirectoryArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        entries: [],
        stderr: "Invalid directory listing request.",
      };
    }
    try {
      const entries = await listDirectoryEntries({
        rootPath: parsed.data.rootPath,
        directoryPath: parsed.data.directoryPath,
      });
      return { ok: true, entries };
    } catch (error) {
      // A folder the OS will not list stays an empty folder in the file tree,
      // as before; `unreadable` lets a caller that needs its contents tell it apart.
      if (error instanceof DirectoryUnreadableError) {
        return { ok: true, entries: [], unreadable: true, stderr: String(error) };
      }
      return {
        ok: false,
        entries: [],
        stderr: String(error),
        ...(error instanceof DirectoryNotFoundError ? { missing: true } : {}),
      };
    }
  });

  ipcMain.handle("fs:archive-workspace-plans", async (_event, args: unknown) => {
    const parsed = ArchiveWorkspacePlansArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid plan archive request." };
    }
    try {
      if (!(await isKnownRoot(parsed.data.rootPath))) {
        return { ok: false, stderr: "Not a known workspace folder." };
      }
      const result = await archiveWorkspacePlanFiles({ workspaceRoot: parsed.data.rootPath });
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:restore-workspace-plans", async (_event, args: unknown) => {
    const parsed = RestoreWorkspacePlansArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid plan restore request." };
    }
    try {
      if (!(await isKnownRoot(parsed.data.rootPath))) {
        return { ok: false, stderr: "Not a known workspace folder." };
      }
      const result = await restoreArchivedWorkspacePlanFiles({
        workspaceRoot: parsed.data.rootPath,
        moves: parsed.data.moves,
      });
      return { ok: true, ...result };
    } catch (error) {
      return { ok: false, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:create-directory", async (_event, args: unknown) => {
    const parsed = FilesystemCreateDirectoryArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid directory create request." };
    }

    const absolutePath = resolveRootDirectoryPath(parsed.data);
    if (!absolutePath) {
      return { ok: false, stderr: "Invalid directory path." };
    }

    try {
      const existingStat = await statIfExists(absolutePath);
      if (existingStat) {
        return existingStat.isDirectory()
          ? { ok: false, alreadyExists: true as const }
          : { ok: false, stderr: "A file already exists at this path." };
      }

      await fs.mkdir(absolutePath, { recursive: true });
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:create-file", async (_event, args: unknown) => {
    const parsed = FilesystemCreateFileArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid file create request." };
    }

    const absolutePath = resolveRootFilePath(parsed.data);
    if (!absolutePath) {
      return { ok: false, stderr: "Invalid file path." };
    }

    try {
      const existingStat = await statIfExists(absolutePath);
      if (existingStat) {
        if (!existingStat.isFile()) {
          return { ok: false, stderr: "A folder already exists at this path." };
        }
        return {
          ok: false as const,
          alreadyExists: true as const,
          revision: revisionFromStat({
            size: existingStat.size,
            mtimeMs: existingStat.mtimeMs,
          }),
        };
      }

      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, "", { encoding: "utf8", flag: "wx" });
      const nextStat = await fs.stat(absolutePath);
      return {
        ok: true as const,
        revision: revisionFromStat({
          size: nextStat.size,
          mtimeMs: nextStat.mtimeMs,
        }),
      };
    } catch (error) {
      return { ok: false as const, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:delete-file", async (_event, args: unknown) => {
    const parsed = FilesystemDeleteFileArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid file delete request." };
    }

    const absolutePath = resolveRootFilePath(parsed.data);
    if (!absolutePath) {
      return { ok: false, stderr: "Invalid file path." };
    }

    try {
      const existingStat = await statIfExists(absolutePath);
      if (!existingStat) {
        return { ok: false as const, stderr: "File does not exist." };
      }
      if (!existingStat.isFile()) {
        return { ok: false as const, stderr: "A folder exists at this path." };
      }

      await fs.unlink(absolutePath);
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:delete-directory", async (_event, args: unknown) => {
    const parsed = FilesystemDeleteDirectoryArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid directory delete request." };
    }

    const absolutePath = resolveRootDirectoryPath(parsed.data);
    const rootPath = path.resolve(parsed.data.rootPath);
    if (!absolutePath || path.resolve(absolutePath) === rootPath) {
      return { ok: false, stderr: "Invalid directory path." };
    }

    try {
      const existingStat = await statIfExists(absolutePath);
      if (!existingStat) {
        return { ok: false as const, stderr: "Folder does not exist." };
      }
      if (!existingStat.isDirectory()) {
        return { ok: false as const, stderr: "A file exists at this path." };
      }

      await fs.rm(absolutePath, { recursive: true, force: false });
      return { ok: true as const };
    } catch (error) {
      return { ok: false as const, stderr: String(error) };
    }
  });

  ipcMain.handle("fs:read-preview-range", async (_event, args: unknown) => {
    const parsed = FilesystemReadPreviewRangeArgsSchema.safeParse(args);
    const absolutePath = parsed.success && resolveRootFilePath(parsed.data);
    if (!parsed.success || !absolutePath) {
      return { ok: false, reason: "unavailable" };
    }
    return readFilePreviewRange(absolutePath, parsed.data);
  });

  ipcMain.handle("fs:read-file", async (_event, args: unknown) => {
    const parsed = FilesystemReadFileArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        content: "",
        revision: "",
        stderr: "Invalid file read request.",
      };
    }
    const absolutePath = resolveRootFilePath(parsed.data);
    if (!absolutePath) {
      return {
        ok: false,
        content: "",
        revision: "",
        stderr: "Invalid file path.",
      };
    }
    try {
      let contentPath = absolutePath;
      let maxSizeBytes = workspaceTextFilePreviewMaxBytes(absolutePath);
      if (parsed.data.pastedText) {
        const [root, target] = await Promise.all([fs.realpath(parsed.data.rootPath), fs.realpath(absolutePath)]);
        const relative = path.relative(root, target);
        const [stave, directory, importId, name, ...extra] = relative.split(path.sep);
        if (
          [stave, directory].join("/") !== ATTACHMENT_IMPORT_DIRECTORY ||
          !importId || !/^[0-9a-f]{8}$/.test(importId) ||
          name !== PASTED_TEXT_FILE_NAME || extra.length > 0
        ) {
          return { ok: false, content: "", revision: "", stderr: "Invalid pasted text path." };
        }
        contentPath = target;
        maxSizeBytes = ATTACHMENT_IMPORT_MAX_BYTES;
      }
      const stat = await fs.stat(contentPath);
      if (!stat.isFile()) {
        return { ok: false, content: "", revision: "", stderr: "Path is not a file." };
      }
      const revision = revisionFromStat({
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
      if (stat.size > maxSizeBytes) {
        return {
          ok: false,
          content: "",
          revision,
          tooLarge: true,
          sizeBytes: stat.size,
          maxSizeBytes,
          stderr: `File is too large to preview (${formatFileSize(stat.size)}).`,
        };
      }

      const content = await fs.readFile(contentPath, "utf8");
      return {
        ok: true,
        content,
        revision,
      };
    } catch (error) {
      return { ok: false, content: "", revision: "", stderr: String(error) };
    }
  });

  ipcMain.handle("fs:read-file-data-url", async (_event, args: unknown) => {
    const parsed = FilesystemFileArgsSchema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        dataUrl: "",
        revision: "",
        stderr: "Invalid file read request.",
      };
    }
    const absolutePath = resolveRootFilePath(parsed.data);
    if (!absolutePath) {
      return {
        ok: false,
        dataUrl: "",
        revision: "",
        stderr: "Invalid file path.",
      };
    }
    try {
      const stat = await fs.stat(absolutePath);
      if (!stat.isFile()) {
        return {
          ok: false,
          dataUrl: "",
          revision: "",
          stderr: "Path is not a file.",
        };
      }
      const revision = revisionFromStat({
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
      if (stat.size > WORKSPACE_IMAGE_PREVIEW_MAX_BYTES) {
        return {
          ok: false,
          dataUrl: "",
          revision,
          tooLarge: true,
          sizeBytes: stat.size,
          maxSizeBytes: WORKSPACE_IMAGE_PREVIEW_MAX_BYTES,
          stderr: `Image is too large to preview (${formatFileSize(stat.size)}).`,
        };
      }

      const buffer = await fs.readFile(absolutePath);
      const mimeType = mimeTypeFromFilePath({ filePath: parsed.data.filePath });
      return {
        ok: true,
        dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
        revision,
      };
    } catch (error) {
      return { ok: false, dataUrl: "", revision: "", stderr: String(error) };
    }
  });

  ipcMain.handle("fs:write-file", async (_event, args: unknown) => {
    const parsed = FilesystemWriteFileArgsSchema.safeParse(args);
    if (!parsed.success) {
      return { ok: false, stderr: "Invalid file write request." };
    }
    const absolutePath = resolveRootFilePath(parsed.data);
    if (!absolutePath) {
      return { ok: false, stderr: "Invalid file path." };
    }
    try {
      return await writeFileWithExpectedRevision({
        filePath: absolutePath,
        content: parsed.data.content,
        expectedRevision: parsed.data.expectedRevision,
      });
    } catch (error) {
      return { ok: false, stderr: String(error) };
    }
  });

  registerFilesystemSearchHandlers(ipcMain);
}
