import { Message } from "conducord/ui";
import type { UiNode } from "conducord/ui";
import type { UploadFile } from "effecord/rest";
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
  GistCodeNotice,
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
import {
  GistAnchorExpiredEmbed,
  GistOverflowEmbed,
  GistRawSourceEmbed,
  GistStaleConflictEmbed,
} from "./GistEmbeds";
import {
  GistInitEditModal,
  GistInitSettingsModal,
  GistNewModal,
  GistSettingsModal,
  GistUpdateModal,
} from "./GistModals";
import type { GistUpdateModalProps } from "./GistModals";

const utf8Encoder = new TextEncoder();

export interface PublicCardOptions {
  readonly files?: ReadonlyArray<UploadFile>;
  readonly clearAttachments?: boolean;
}

const publicCard = (card: CardRender, options?: PublicCardOptions): UiNode => (
  <Message
    allowedMentions={DiscordConstants.ALLOWED_MENTIONS_NONE}
    {...(options?.clearAttachments === true ? { attachments: [] } : {})}
    {...(options?.files !== undefined ? { files: options.files } : {})}
  >
    <GistPublicCard card={card} />
  </Message>
);

const initCard = (state: InitDraftState, files?: ReadonlyArray<UploadFile>): UiNode => (
  <Message ephemeral {...(files !== undefined ? { files } : {})}>
    <GistInitCard state={state} />
  </Message>
);

const initEditModal = (state: InitDraftState): UiNode => <GistInitEditModal state={state} />;

const initSettingsModal = (state: InitDraftState, surface: GistSurface): UiNode => (
  <GistInitSettingsModal state={state} surface={surface} />
);

const newModal = (surface: GistSurface): UiNode => <GistNewModal surface={surface} />;

const updateModal = (params: GistUpdateModalProps): UiNode => <GistUpdateModal {...params} />;

const settingsModal = (originMsgId: string, head: HeadModal, surface: GistSurface): UiNode => (
  <GistSettingsModal originMsgId={originMsgId} head={head} surface={surface} />
);

const draftPreview = (originMsgId: string, draft: PrepareDraftResult): UiNode => (
  <Message ephemeral>
    <GistDraftPreview originMsgId={originMsgId} draft={draft} />
  </Message>
);

const revertPreview = (originMsgId: string, commit: CommitInspect, draftHash: string): UiNode => (
  <Message ephemeral>
    <GistRevertPreview originMsgId={originMsgId} commit={commit} draftHash={draftHash} />
  </Message>
);

const logPage = (originMsgId: string, log: LogPage, includeAnchorFile: boolean = false): UiNode => (
  <Message ephemeral>
    <GistLogPage originMsgId={originMsgId} log={log} includeAnchorFile={includeAnchorFile} />
  </Message>
);

const commitInspector = (
  originMsgId: string,
  commit: CommitInspect,
  includeAnchorFile: boolean = false,
): UiNode => (
  <Message ephemeral>
    <GistCommitInspector
      originMsgId={originMsgId}
      commit={commit}
      includeAnchorFile={includeAnchorFile}
    />
  </Message>
);

const notice = (
  heading: string,
  body: string,
  accentColor: number = GistConstants.ACCENT_INFO,
): UiNode => (
  <Message ephemeral>
    <GistNotice heading={heading} body={body} accentColor={accentColor} />
  </Message>
);

const codeNotice = (
  heading: string,
  lang: string,
  code: string,
  accentColor: number = GistConstants.ACCENT_INFO,
): UiNode => (
  <Message ephemeral>
    <GistCodeNotice heading={heading} lang={lang} code={code} accentColor={accentColor} />
  </Message>
);

const help = (): UiNode => (
  <Message ephemeral>
    <GistHelpCard />
  </Message>
);

const diff = (diffData: DiffInspect): UiNode => (
  <Message ephemeral>
    <GistDiffView diff={diffData} />
  </Message>
);

const metadata = (meta: MetadataInspect): UiNode => (
  <Message ephemeral>
    <GistMetadataView meta={meta} />
  </Message>
);

const rawSource = (view: FormattedView): UiNode => {
  const safeBase = view.title.replace(/[^a-zA-Z0-9._-]+/gu, "_").slice(0, 64) || "gist";
  const filename = `${safeBase}.${view.ext}`;

  const file = DiscordClient.makeUploadFile(
    filename,
    utf8Encoder.encode(view.rawContent),
    "text/plain",
  );

  return (
    <Message ephemeral files={[file]}>
      <GistRawSourceEmbed view={view} filename={filename} />
    </Message>
  );
};

interface OverflowParams {
  readonly title: string;
  readonly summary: string;
  readonly filename: string;
  readonly text: string;
  readonly accentColor?: number;
}

const overflow = (params: OverflowParams): UiNode => {
  const file = DiscordClient.makeUploadFile(
    params.filename,
    utf8Encoder.encode(params.text),
    "text/plain",
  );

  return (
    <Message ephemeral files={[file]}>
      <GistOverflowEmbed
        title={params.title}
        summary={params.summary}
        accentColor={params.accentColor}
      />
    </Message>
  );
};

const staleConflict = (conflict: StaleConflict): UiNode => {
  const file = DiscordClient.makeUploadFile(
    `unsaved-draft.${conflict.ext}`,
    utf8Encoder.encode(conflict.unsavedContent),
    "text/plain",
  );

  return (
    <Message ephemeral files={[file]}>
      <GistStaleConflictEmbed conflict={conflict} />
    </Message>
  );
};

interface AnchorExpiredParams {
  readonly unsavedContent: string;
  readonly unsavedMessage: string;
  readonly inlineOk: boolean;
}

const anchorExpired = (params: AnchorExpiredParams): UiNode => {
  const file = DiscordClient.makeUploadFile(
    "unsaved-draft.txt",
    utf8Encoder.encode(params.unsavedContent),
    "text/plain",
  );

  return (
    <Message ephemeral files={[file]}>
      <GistAnchorExpiredEmbed {...params} />
    </Message>
  );
};

export const GistPayloads = {
  publicCard,
  initCard,
  initEditModal,
  initSettingsModal,
  newModal,
  updateModal,
  settingsModal,
  draftPreview,
  revertPreview,
  logPage,
  commitInspector,
  notice,
  codeNotice,
  help,
  diff,
  metadata,
  rawSource,
  overflow,
  staleConflict,
  anchorExpired,
} as const;
