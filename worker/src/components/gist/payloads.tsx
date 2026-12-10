import { Ui } from "conducord/ui";
import type { UiNode } from "conducord/ui";
import { Effect } from "effect";
import type { Embed, MessageComponent } from "effecord/model/message";
import type {
  EditMessageBody,
  EditWebhookMessageBody,
  ExecuteWebhookBody,
  InteractionModalCallbackData,
  UploadFile,
} from "effecord/rest";
import { DiscordConstants } from "@/shared/constants";
import { DiscordClient } from "@/shared/discord";
import { GistConstants } from "@/features/gist/constants";
import type { InitDraftState } from "@/features/gist/domain";
import type { GistSurface } from "@/features/gist/surface";
import type {
  CardRender,
  CommitInspect,
  DiffInspect,
  FormattedView,
  HeadModal,
  LogPage,
  MetadataInspect,
  PrepareDraftResult,
  StaleConflict,
} from "@/features/gist/wasm";
import {
  GistCommitInspector,
  GistDiffView,
  GistDraftPreview,
  GistHelpCard,
  GistInitCard,
  GistLogPage,
  GistMetadataView,
  GistNotice,
  GistPublicCard,
  GistRevertPreview,
} from "./GistCard";
import { GistOverflowEmbed, GistRawSourceEmbed } from "./GistEmbeds";
import {
  GistInitEditModal,
  GistInitSettingsModal,
  GistNewModal,
  GistSettingsModal,
  GistUpdateModal,
} from "./GistModals";
import type { GistUpdateModalProps } from "./GistModals";

const utf8Encoder = new TextEncoder();

const compileComponents = (node: UiNode): ReadonlyArray<MessageComponent> =>
  Effect.runSync(Ui.make(node)).components;

const compileComponent = (node: UiNode): MessageComponent => Effect.runSync(Ui.makeComponent(node));

const compileModal = (node: UiNode): InteractionModalCallbackData =>
  Effect.runSync(Ui.makeModal(node));

const compileEmbed = (node: UiNode): Embed => Effect.runSync(Ui.makeEmbed(node));

const wrapCodeblock = (lang: string, text: string): string => {
  const escaped = text.replaceAll("```", "`\u200b``");

  return `\`\`\`${lang}\n${escaped}\n\`\`\``;
};

const publicCard = (card: CardRender): MessageComponent =>
  compileComponent(<GistPublicCard card={card} />);

const publicCardPatchBody = (card: CardRender): EditMessageBody => ({
  components: [publicCard(card)],
  flags: DiscordConstants.FLAG_COMPONENTS_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
  attachments: [],
});

const publicCardWebhookPatchBody = (card: CardRender): EditWebhookMessageBody => ({
  components: [publicCard(card)],
  flags: DiscordConstants.FLAG_COMPONENTS_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
  attachments: [],
});

const publicCardInPlacePatchBody = (card: CardRender): EditWebhookMessageBody => ({
  components: [publicCard(card)],
  flags: DiscordConstants.FLAG_COMPONENTS_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
});

const initCardComponents = (state: InitDraftState): ReadonlyArray<MessageComponent> =>
  compileComponents(<GistInitCard state={state} />);

const initEditModal = (state: InitDraftState): InteractionModalCallbackData =>
  compileModal(<GistInitEditModal state={state} />);

const initSettingsModal = (
  state: InitDraftState,
  surface: GistSurface,
): InteractionModalCallbackData =>
  compileModal(<GistInitSettingsModal state={state} surface={surface} />);

const newModal = (surface: GistSurface): InteractionModalCallbackData =>
  compileModal(<GistNewModal surface={surface} />);

const updateModal = (params: GistUpdateModalProps): InteractionModalCallbackData =>
  compileModal(<GistUpdateModal {...params} />);

const settingsModal = (
  originMsgId: string,
  head: HeadModal,
  surface: GistSurface,
): InteractionModalCallbackData =>
  compileModal(<GistSettingsModal originMsgId={originMsgId} head={head} surface={surface} />);

const draftPreviewComponents = (
  originMsgId: string,
  draft: PrepareDraftResult,
): ReadonlyArray<MessageComponent> =>
  compileComponents(<GistDraftPreview originMsgId={originMsgId} draft={draft} />);

const revertPreviewComponents = (
  originMsgId: string,
  commit: CommitInspect,
  draftHash: string,
): ReadonlyArray<MessageComponent> =>
  compileComponents(
    <GistRevertPreview originMsgId={originMsgId} commit={commit} draftHash={draftHash} />,
  );

const logPageComponents = (
  originMsgId: string,
  log: LogPage,
  includeAnchorFile: boolean = false,
): ReadonlyArray<MessageComponent> =>
  compileComponents(
    <GistLogPage originMsgId={originMsgId} log={log} includeAnchorFile={includeAnchorFile} />,
  );

const commitInspectorComponents = (
  originMsgId: string,
  commit: CommitInspect,
  includeAnchorFile: boolean = false,
): ReadonlyArray<MessageComponent> =>
  compileComponents(
    <GistCommitInspector
      originMsgId={originMsgId}
      commit={commit}
      includeAnchorFile={includeAnchorFile}
    />,
  );

const ephemeralNoticeComponents = (
  heading: string,
  body: string,
  accentColor: number = GistConstants.ACCENT_INFO,
): ReadonlyArray<MessageComponent> =>
  compileComponents(<GistNotice heading={heading} body={body} accentColor={accentColor} />);

const helpComponents = (): ReadonlyArray<MessageComponent> => compileComponents(<GistHelpCard />);

export interface EmbedWithFilesPayload {
  readonly embeds: ReadonlyArray<Embed>;
  readonly files: ReadonlyArray<UploadFile>;
}

const rawSourceV1 = (view: FormattedView): EmbedWithFilesPayload => {
  const safeBase = view.title.replace(/[^a-zA-Z0-9._-]+/gu, "_").slice(0, 64) || "gist";
  const filename = `${safeBase}.${view.ext}`;

  return {
    embeds: [compileEmbed(<GistRawSourceEmbed view={view} filename={filename} />)],
    files: [
      DiscordClient.makeUploadFile(filename, utf8Encoder.encode(view.rawContent), "text/plain"),
    ],
  };
};

interface OverflowV1Params {
  readonly title: string;
  readonly summary: string;
  readonly filename: string;
  readonly text: string;
  readonly accentColor?: number;
}

const overflowV1 = (params: OverflowV1Params): EmbedWithFilesPayload => ({
  embeds: [
    compileEmbed(
      <GistOverflowEmbed
        title={params.title}
        summary={params.summary}
        accentColor={params.accentColor}
      />,
    ),
  ],
  files: [
    DiscordClient.makeUploadFile(params.filename, utf8Encoder.encode(params.text), "text/plain"),
  ],
});

const staleConflictV1 = (conflict: StaleConflict): EmbedWithFilesPayload => {
  const summary = [
    `HEAD moved from \`${conflict.expectedHash}\` to **v${conflict.headVersion}** (\`${conflict.headHash}\`) by <@${conflict.headAuthorId}> \`${conflict.headAuthorName}@${conflict.headAuthorId}\`.`,
    "Your draft was NOT applied so newer edits were preserved.",
    conflict.inlineOk
      ? `Your unsaved draft is attached and shown below:\n\`\`\`${conflict.ext}\n${conflict.unsavedContent}\n\`\`\``
      : "Your full unsaved draft is attached below as a downloadable file.",
  ].join("\n\n");

  return overflowV1({
    title: `Stale Conflict — ${conflict.title}`,
    summary: summary.slice(0, 4096),
    filename: `unsaved-draft.${conflict.ext}`,
    text: conflict.unsavedContent,
    accentColor: GistConstants.ACCENT_ERROR,
  });
};

interface AnchorExpiredV1Params {
  readonly unsavedContent: string;
  readonly unsavedMessage: string;
  readonly inlineOk: boolean;
}

const anchorExpiredV1 = (params: AnchorExpiredV1Params): EmbedWithFilesPayload => {
  const summary = [
    `The ${GistConstants.EPHEMERAL_TTL_MINUTES}-minute preview window expired before this commit was saved.`,
    "Click **Update** on the public gist again and paste your edits below so nothing is lost.",
    `Commit message: \`${params.unsavedMessage}\``,
    params.inlineOk
      ? `Your unsaved draft is attached and shown below:\n\`\`\`txt\n${params.unsavedContent}\n\`\`\``
      : "Your full unsaved draft is attached below as `unsaved-draft.txt`.",
  ].join("\n\n");

  return overflowV1({
    title: "Preview Window Expired",
    summary: summary.slice(0, 4096),
    filename: "unsaved-draft.txt",
    text: params.unsavedContent,
    accentColor: GistConstants.ACCENT_WARNING,
  });
};

const diffResponseComponents = (diff: DiffInspect): ReadonlyArray<MessageComponent> =>
  compileComponents(<GistDiffView diff={diff} />);

const metadataResponseComponents = (meta: MetadataInspect): ReadonlyArray<MessageComponent> =>
  compileComponents(<GistMetadataView meta={meta} />);

const webhookPatchV2Body = (
  components: ReadonlyArray<MessageComponent>,
  clearAttachments: boolean = false,
): EditWebhookMessageBody =>
  clearAttachments
    ? {
        components,
        flags: DiscordConstants.FLAG_EPHEMERAL_V2,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
        attachments: [],
      }
    : {
        components,
        flags: DiscordConstants.FLAG_EPHEMERAL_V2,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
      };

const webhookPatchV1Body = (
  embeds: ReadonlyArray<Embed>,
  clearAttachments: boolean = false,
): EditWebhookMessageBody =>
  clearAttachments
    ? {
        embeds,
        flags: DiscordConstants.FLAG_EPHEMERAL,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
        attachments: [],
      }
    : {
        embeds,
        flags: DiscordConstants.FLAG_EPHEMERAL,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
      };

const followupV2Body = (components: ReadonlyArray<MessageComponent>): ExecuteWebhookBody => ({
  components,
  flags: DiscordConstants.FLAG_EPHEMERAL_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
});

const followupV1Body = (embeds: ReadonlyArray<Embed>): ExecuteWebhookBody => ({
  embeds,
  flags: DiscordConstants.FLAG_EPHEMERAL,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
});

export const GistPayloads = {
  publicCard,
  publicCardPatchBody,
  publicCardWebhookPatchBody,
  publicCardInPlacePatchBody,
  initCardComponents,
  initEditModal,
  initSettingsModal,
  newModal,
  updateModal,
  settingsModal,
  draftPreviewComponents,
  revertPreviewComponents,
  logPageComponents,
  commitInspectorComponents,
  ephemeralNoticeComponents,
  helpComponents,
  rawSourceV1,
  overflowV1,
  staleConflictV1,
  anchorExpiredV1,
  wrapCodeblock,
  diffResponseComponents,
  metadataResponseComponents,
  webhookPatchV2Body,
  webhookPatchV1Body,
  followupV2Body,
  followupV1Body,
} as const;
