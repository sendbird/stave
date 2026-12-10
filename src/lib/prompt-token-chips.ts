import { i18n } from "@/i18n/runtime";
import type { CommandPaletteItem } from "@/lib/commands";
import { stripTrailingUrlPunctuation } from "@/lib/external-links";
import {
  formatGenericLinkLabel,
  resolveServiceLinkBadge,
  type ServiceLinkKind,
} from "@/lib/service-link-badges";
import type { SkillCatalogEntry } from "@/lib/skills/types";
import {
  splitPastedTextBlocks,
  type PastedTextBlock,
} from "@/lib/pasted-text-blocks";
import {
  getWorkspaceInformationReferenceLabel,
  resolveWorkspaceInformationReferenceFromToken,
  type WorkspaceInformationReference,
  type WorkspaceInformationReferenceOption,
} from "@/lib/workspace-information-references";

export type PromptTokenKind = "command" | "skill" | "information" | "link" | "pasted";

export interface PromptTokenDescriptor {
  kind: PromptTokenKind;
  token: string;
  label: string;
  detail?: string;
  informationReference?: WorkspaceInformationReference;
  serviceLink?: ServiceLinkKind;
  pastedTextBlock?: PastedTextBlock;
}

export type PromptTokenSegment =
  | { type: "text"; text: string }
  | { type: "token"; descriptor: PromptTokenDescriptor };

export interface PromptTokenParseOptions {
  commandPaletteItems?: readonly CommandPaletteItem[];
  skillPaletteItems?: readonly SkillCatalogEntry[];
  workspaceInformationReferenceOptions?: readonly WorkspaceInformationReferenceOption[];
  allowGenericCommandTokens?: boolean;
  allowGenericSkillTokens?: boolean;
  /** Also chip http(s) URLs that match no known service, labeled by host and path. */
  allowGenericLinkTokens?: boolean;
  /**
   * Chip a URL only once non-URL text follows it (whitespace, a quote, a
   * pasted block). A URL still being typed at the end of the prompt, including
   * one ending in `:`, `.` or `?`, stays plain text and editable.
   */
  deferTrailingLinkTokens?: boolean;
  /**
   * The editor's selection as character offsets into the prompt. A URL with a
   * selection endpoint inside it or at its end stays plain text, so a URL
   * typed or edited mid-prompt is not chipped until the caret leaves it.
   */
  editingRange?: { start: number; end: number };
  /**
   * Start offsets of links the editor already shows as chips. When only the
   * selection moved, these stay chips even if a selection end touches them or
   * the punctuation after them, so arrow keys and Shift+arrow step over a link.
   */
  keepLinkChipsAt?: readonly number[];
  /** Pasted text to show as one collapsed chip. Matched before other tokens. */
  pastedTextBlocks?: readonly PastedTextBlock[];
}

const COMMAND_TOKEN_PATTERN = /^\/[A-Za-z0-9:._-]+/;
const SKILL_TOKEN_PATTERN = /^\$[A-Za-z0-9._-]+/;
const INFORMATION_TOKEN_PATTERN =
  /^@(?:info(?::[^\s.,;!?)]*)?|(?:lens|web)(?![A-Za-z0-9_-]))/i;
const LINK_TOKEN_PATTERN = /^https?:\/\/[^\s<>"'`]+/i;

function isTokenBoundaryBefore(text: string, index: number) {
  if (index === 0) {
    return true;
  }
  return /\s|\(/.test(text[index - 1] ?? "");
}

function buildCommandMap(items: readonly CommandPaletteItem[] | undefined) {
  return new Map((items ?? []).map((item) => [item.command.toLowerCase(), item]));
}

function buildSkillMap(items: readonly SkillCatalogEntry[] | undefined) {
  return new Map((items ?? []).map((item) => [item.slug.toLowerCase(), item]));
}

function buildInformationMap(
  items: readonly WorkspaceInformationReferenceOption[] | undefined,
) {
  return new Map(
    (items ?? []).map((item) => [
      item.reference.token.toLowerCase(),
      item,
    ]),
  );
}

function resolveCommandDescriptor(args: {
  token: string;
  commandMap: Map<string, CommandPaletteItem>;
  allowGeneric: boolean;
  genericAtLineStart: boolean;
}): PromptTokenDescriptor | null {
  const item = args.commandMap.get(args.token.toLowerCase());
  if (item) {
    return {
      kind: "command",
      token: item.command,
      label: item.command,
      detail: item.description,
    };
  }
  if (
    !args.allowGeneric ||
    !args.genericAtLineStart ||
    !/[A-Za-z]/.test(args.token)
  ) {
    return null;
  }
  return {
    kind: "command",
    token: args.token,
    label: args.token,
  };
}

function resolveSkillDescriptor(args: {
  token: string;
  skillMap: Map<string, SkillCatalogEntry>;
  allowGeneric: boolean;
}): PromptTokenDescriptor | null {
  const slug = args.token.slice(1);
  const item = args.skillMap.get(slug.toLowerCase());
  if (item) {
    return {
      kind: "skill",
      token: `$${item.slug}`,
      label: item.name || item.slug,
      detail: `$${item.slug}`,
    };
  }
  if (!args.allowGeneric || !/[A-Za-z_-]/.test(slug)) {
    return null;
  }
  return {
    kind: "skill",
    token: args.token,
    label: args.token,
  };
}

function resolveInformationDescriptor(args: {
  token: string;
  informationMap: Map<string, WorkspaceInformationReferenceOption>;
}): PromptTokenDescriptor | null {
  const option = args.informationMap.get(args.token.toLowerCase());
  const reference =
    option?.reference ?? resolveWorkspaceInformationReferenceFromToken(args.token);
  if (!reference) {
    return null;
  }
  return {
    kind: "information",
    token: reference.token,
    label: getWorkspaceInformationReferenceLabel(reference),
    detail:
      reference.section === "lens" || reference.section === "web"
        ? reference.section === "lens"
          ? i18n.t("app:promptTokenChips.lensBrowser")
          : i18n.t("app:promptTokenChips.providerBrowser")
        : reference.scope === "section"
          ? i18n.t("app:promptTokenChips.informationSection")
          : i18n.t("app:promptTokenChips.informationItem"),
    informationReference: reference,
  };
}

function isBeingEdited(
  range: PromptTokenParseOptions["editingRange"],
  start: number,
  end: number,
) {
  if (!range) {
    return false;
  }
  // `start < offset`: a caret right before the URL is not editing it.
  return [range.start, range.end].some(
    (offset) => start < offset && offset <= end,
  );
}

function resolveLinkDescriptor(args: {
  slice: string;
  options: PromptTokenParseOptions;
  textFollowsSlice: boolean;
  /** Offset of `slice` in the whole prompt. */
  offset: number;
}): {
  descriptor: PromptTokenDescriptor;
  length: number;
} | null {
  const raw = args.slice.match(LINK_TOKEN_PATTERN)?.[0];
  if (!raw) {
    return null;
  }
  // `raw` already swallows trailing `.`, `:` or `?`, so a URL counts as
  // finished only when something outside the URL pattern follows it.
  if (
    args.options.deferTrailingLinkTokens &&
    raw.length === args.slice.length &&
    !args.textFollowsSlice
  ) {
    return null;
  }
  if (
    !args.options.keepLinkChipsAt?.includes(args.offset) &&
    isBeingEdited(args.options.editingRange, args.offset, args.offset + raw.length)
  ) {
    return null;
  }
  const { candidate } = stripTrailingUrlPunctuation(raw);
  if (!candidate) {
    return null;
  }
  const badge = resolveServiceLinkBadge(candidate);
  if (badge) {
    return {
      descriptor: {
        kind: "link",
        token: candidate,
        label: badge.label,
        detail: candidate,
        serviceLink: badge.kind,
      },
      length: candidate.length,
    };
  }
  const label = args.options.allowGenericLinkTokens
    ? formatGenericLinkLabel(candidate)
    : null;
  return label
    ? {
        descriptor: { kind: "link", token: candidate, label, detail: candidate },
        length: candidate.length,
      }
    : null;
}

function resolveDescriptorAt(args: {
  text: string;
  index: number;
  commandMap: Map<string, CommandPaletteItem>;
  skillMap: Map<string, SkillCatalogEntry>;
  informationMap: Map<string, WorkspaceInformationReferenceOption>;
  options: PromptTokenParseOptions;
  part: InlinePart;
}): { descriptor: PromptTokenDescriptor; end: number } | null {
  const slice = args.text.slice(args.index);
  const first = slice[0];

  if (first === "/") {
    const token = slice.match(COMMAND_TOKEN_PATTERN)?.[0];
    const descriptor = token
      ? resolveCommandDescriptor({
          token,
          commandMap: args.commandMap,
          allowGeneric: Boolean(args.options.allowGenericCommandTokens),
          genericAtLineStart:
            args.index === 0 || args.text[args.index - 1] === "\n",
        })
      : null;
    return descriptor ? { descriptor, end: args.index + token!.length } : null;
  }

  if (first === "$") {
    const token = slice.match(SKILL_TOKEN_PATTERN)?.[0];
    const descriptor = token
      ? resolveSkillDescriptor({
          token,
          skillMap: args.skillMap,
          allowGeneric: Boolean(args.options.allowGenericSkillTokens),
        })
      : null;
    return descriptor ? { descriptor, end: args.index + token!.length } : null;
  }

  if (first === "@") {
    const token = slice.match(INFORMATION_TOKEN_PATTERN)?.[0];
    const descriptor = token
      ? resolveInformationDescriptor({
          token,
          informationMap: args.informationMap,
        })
      : null;
    return descriptor ? { descriptor, end: args.index + token!.length } : null;
  }

  if (first === "h" || first === "H") {
    const resolved = resolveLinkDescriptor({
      slice,
      options: args.options,
      textFollowsSlice: args.part.textFollows,
      offset: args.part.offset + args.index,
    });
    return resolved
      ? { descriptor: resolved.descriptor, end: args.index + resolved.length }
      : null;
  }

  return null;
}

export function describePastedTextBlock(
  block: PastedTextBlock,
): PromptTokenDescriptor {
  return {
    kind: "pasted",
    token: block.text,
    label: i18n.t("app:promptTokenChips.pastedText", {
      id: block.id,
      count: block.lineCount,
    }),
    detail: block.text.split(/\r\n|\r|\n/, 3).map((line) =>
      line.length > 120 ? line.slice(0, 120) + "…" : line,
    ).join("\n"),
    pastedTextBlock: block,
  };
}

export function parsePromptTokenSegments(
  text: string,
  options: PromptTokenParseOptions = {},
): PromptTokenSegment[] {
  if (!text) {
    return [];
  }
  if (!options.pastedTextBlocks?.length) {
    return parseInlineTokenSegments(text, options, { offset: 0, textFollows: false });
  }
  const parts = splitPastedTextBlocks(text, options.pastedTextBlocks);
  let offset = 0;
  return parts.flatMap((part, index): PromptTokenSegment[] => {
    const partOffset = offset;
    offset += part.type === "pasted" ? part.block.text.length : part.text.length;
    return part.type === "pasted"
      ? [{ type: "token", descriptor: describePastedTextBlock(part.block) }]
      : parseInlineTokenSegments(part.text, options, {
          offset: partOffset,
          textFollows: index < parts.length - 1,
        });
  });
}

/** Where an inline text part sits in the whole prompt. */
interface InlinePart {
  /** Offset of the part's first character in the prompt. */
  offset: number;
  /** More prompt text (e.g. a pasted block) comes after the part. */
  textFollows: boolean;
}

function parseInlineTokenSegments(
  text: string,
  options: PromptTokenParseOptions,
  part: InlinePart,
): PromptTokenSegment[] {
  const commandMap = buildCommandMap(options.commandPaletteItems);
  const skillMap = buildSkillMap(options.skillPaletteItems);
  const informationMap = buildInformationMap(
    options.workspaceInformationReferenceOptions,
  );
  const segments: PromptTokenSegment[] = [];
  let textStart = 0;
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    if (
      (char === "/" || char === "$" || char === "@" || char === "h" || char === "H") &&
      isTokenBoundaryBefore(text, index)
    ) {
      const resolved = resolveDescriptorAt({
        text,
        index,
        commandMap,
        skillMap,
        informationMap,
        options,
        part,
      });
      if (resolved) {
        if (textStart < index) {
          segments.push({ type: "text", text: text.slice(textStart, index) });
        }
        segments.push({ type: "token", descriptor: resolved.descriptor });
        index = resolved.end;
        textStart = index;
        continue;
      }
    }
    index += 1;
  }

  if (textStart < text.length) {
    segments.push({ type: "text", text: text.slice(textStart) });
  }

  return segments;
}

export function getPromptTokenSegmentSignature(
  segments: readonly PromptTokenSegment[],
) {
  return segments
    .filter((segment): segment is Extract<PromptTokenSegment, { type: "token" }> =>
      segment.type === "token",
    )
    .map(
      (segment) =>
        `${segment.descriptor.kind}:${segment.descriptor.token}:${segment.descriptor.label}`,
    )
    .join("|");
}
