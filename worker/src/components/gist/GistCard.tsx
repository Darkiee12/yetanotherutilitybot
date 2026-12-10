import {
  ActionRow,
  Button,
  CodeBlock,
  Container,
  File,
  Format,
  Message,
  SelectOption,
  Separator,
  StringSelect,
  TextDisplay,
} from "conducord/ui";
import type { UiNode } from "conducord/ui";
import { Array as Arr, Match, Option, Schema } from "effect";
import { GistConstants } from "@/features/gist/constants";
import { ActionLinks } from "@/conducord.actions.gen";
import { CommitHash, DraftHash, PositiveVersion } from "@/features/gist/domain";
import type { InitDraftState } from "@/features/gist/domain";
import type {
  CardRender,
  CommitInspect,
  DiffInspect,
  LogPage,
  MetadataInspect,
  PrepareDraftResult,
} from "@/features/gist/wasm";

const decodeCommitHash = Schema.decodeSync(CommitHash);
const decodeDraftHash = Schema.decodeSync(DraftHash);
const decodePositiveVersion = Schema.decodeSync(PositiveVersion);

const resolveExtLabel = (ext: string | null | undefined): string =>
  Option.fromNullishOr(ext).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrElse(() => GistConstants.DEFAULT_EXT),
  );

export const formatDeadlineChoiceLabel = (choice: Option.Option<string>): string =>
  Option.match(choice, {
    onNone: () => "Unlimited",
    onSome: (val) =>
      Match.value(val).pipe(
        Match.when("1h", () => "1 Hour"),
        Match.when("24h", () => "24 Hours"),
        Match.when("7d", () => "7 Days"),
        Match.when("30d", () => "30 Days"),
        Match.orElse(() => "Unlimited"),
      ),
  });

export interface GistPublicCardProps {
  readonly card: CardRender;
}

export const GistPublicCard = ({ card }: GistPublicCardProps): UiNode => (
  <Container accentColor={GistConstants.ACCENT_PUBLIC_CARD}>
    <TextDisplay>{card.headerText}</TextDisplay>
    <TextDisplay>{card.bodyText}</TextDisplay>
    <Separator divider spacing="small" />
    <ActionRow>
      <Button
        style="primary"
        customId={ActionLinks.gist.updateButton()}
        label="Update"
        disabled={card.isReadOnly}
      />
      {card.spoiler && (
        <Button style="secondary" customId={ActionLinks.gist.revealButton()} label="Reveal" />
      )}
      <Button style="secondary" customId={ActionLinks.gist.logOpen(0)} label="Log" />
      <Button style="secondary" customId={ActionLinks.gist.settingButton()} label="Setting" />
      <Button style="secondary" customId={ActionLinks.gist.repostButton()} label="Repost" />
    </ActionRow>
    <ActionRow>
      <StringSelect customId={ActionLinks.gist.toolSelect()} placeholder="Inspect & Tools...">
        <SelectOption label="Advance View" value="adv" description="Line-numbered view of HEAD" />
        <SelectOption label="Blame" value="blm" description="Line-by-line authorship history" />
        <SelectOption
          label="Metadata"
          value="meta"
          description="Stats, permissions, and top contributors"
        />
        <SelectOption
          label="Copy Raw Source"
          value="raw"
          description="V1 mobile-copyable source and file download"
        />
        <SelectOption
          label="Fork (Full History)"
          value="fork_full"
          description="Clone this gist with all commits as your own"
        />
        <SelectOption
          label="Fork (Latest Only)"
          value="fork_shallow"
          description="Shallow fork (depth=1) from latest commit only"
        />
      </StringSelect>
    </ActionRow>
    <File url={`attachment://${GistConstants.HISTORY_FILENAME}`} spoiler />
  </Container>
);

export interface GistInitCardProps {
  readonly state: InitDraftState;
}

export const GistInitCard = ({ state }: GistInitCardProps): UiNode => {
  const extLabel = resolveExtLabel(state.ext);
  const hasContent = state.content.length > 0;

  const policyLabel = state.spoiler
    ? `${state.editable ? "Editable" : "Read-only"}, Spoiler`
    : state.editable
      ? "Editable"
      : "Read-only";

  const deadlineLabel = formatDeadlineChoiceLabel(Option.fromNullishOr(state.deadlineChoice));

  const editorsLabel =
    state.allowedEditors.length === 0 ? "Anyone" : `${state.allowedEditors.length} selected`;

  const commitMsg = Option.fromNullishOr(state.commitMessage).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrElse(() => `Create ${state.title}.${extLabel}`),
  );

  return (
    <Container accentColor={hasContent ? GistConstants.ACCENT_PREVIEW : GistConstants.ACCENT_INFO}>
      <TextDisplay>
        <Format heading={3}>
          {`New Gist — ${state.title} (`}
          <Format code>{extLabel}</Format>
          {")"}
        </Format>
        {"\nPolicy: "}
        <Format bold>{policyLabel}</Format>
        {" | Deadline: "}
        <Format bold>{deadlineLabel}</Format>
        {" | Editors: "}
        <Format bold>{editorsLabel}</Format>
        {"\n"}
        {hasContent ? (
          <>
            {"Message: "}
            <Format code>{commitMsg}</Format>
            {` | Ready to commit. Expires after ${GistConstants.EPHEMERAL_TTL_MINUTES} minutes.`}
          </>
        ) : (
          <>
            {"Initialized empty gist ("}
            <Format code>git init</Format>
            {"). Click "}
            <Format bold>Edit</Format>
            {" to add content or "}
            <Format bold>Settings</Format>
            {" to configure."}
          </>
        )}
      </TextDisplay>
      <TextDisplay>
        {hasContent ? (
          <>
            <CodeBlock language={extLabel}>{state.content}</CodeBlock>
            {state.spoiler && (
              <>
                {"\n"}
                <Format subtext>
                  {"Spoiler policy enabled — content will be hidden behind a "}
                  <Format bold>Reveal</Format>
                  {" button once committed."}
                </Format>
              </>
            )}
          </>
        ) : (
          <Format italic>(empty — no commits yet)</Format>
        )}
      </TextDisplay>
      <Separator divider spacing="small" />
      <ActionRow>
        <Button
          style="success"
          customId={ActionLinks.gist.initCommitButton()}
          label="Commit"
          disabled={!hasContent}
        />
        <Button
          style="secondary"
          customId={ActionLinks.gist.initDiffButton()}
          label="Diff"
          disabled={!hasContent}
        />
        <Button style="primary" customId={ActionLinks.gist.initEditButton()} label="Edit" />
        <Button
          style="secondary"
          customId={ActionLinks.gist.initSettingButton()}
          label="Settings"
        />
      </ActionRow>
      <File url={`attachment://${GistConstants.INIT_FILENAME}`} spoiler />
    </Container>
  );
};

export interface GistDraftPreviewProps {
  readonly originMsgId: string;
  readonly draft: PrepareDraftResult;
}

export const GistDraftPreview = ({ originMsgId, draft }: GistDraftPreviewProps): UiNode => (
  <Container
    accentColor={draft.headMoved ? GistConstants.ACCENT_WARNING : GistConstants.ACCENT_PREVIEW}
  >
    <TextDisplay>
      <Format heading={3}>{`Draft Preview — ${draft.title}`}</Format>
      {"\nMessage: "}
      <Format code>{draft.commitMessage}</Format>
      {" | Diff: "}
      <Format code>{`+${draft.added} -${draft.removed}`}</Format>
      {" | Base: "}
      <Format code>{draft.baseHash}</Format>
      {`\nEphemeral draft expires after ${GistConstants.EPHEMERAL_TTL_MINUTES} minutes.`}
      {draft.headMoved && (
        <>
          {"\n"}
          <Format bold>Warning:</Format>
          {" HEAD moved from "}
          <Format code>{draft.baseHash}</Format>
          {" to "}
          <Format code>{draft.headHash}</Format>
          {` (v${draft.headVersion}) while you were editing. Committing will report a stale conflict without overwriting newer edits.`}
        </>
      )}
    </TextDisplay>
    <TextDisplay>{draft.renderedBody}</TextDisplay>
    <Separator divider spacing="small" />
    <ActionRow>
      <Button
        style="success"
        customId={ActionLinks.gist.commitButton(
          originMsgId,
          decodeCommitHash(draft.baseHash),
          decodeDraftHash(draft.draftHash),
        )}
        label="Commit"
      />
      <Button
        style="secondary"
        customId={ActionLinks.gist.diffButton(
          originMsgId,
          decodeCommitHash(draft.baseHash),
          decodeDraftHash(draft.draftHash),
        )}
        label="Diff"
      />
      <Button
        style="primary"
        customId={ActionLinks.gist.editAgainButton(
          originMsgId,
          decodeCommitHash(draft.baseHash),
          decodeDraftHash(draft.draftHash),
        )}
        label="Edit Again"
      />
    </ActionRow>
    <File url={`attachment://${GistConstants.DRAFT_FILENAME}`} spoiler />
  </Container>
);

export interface GistRevertPreviewProps {
  readonly originMsgId: string;
  readonly commit: CommitInspect;
  readonly draftHash: string;
}

export const GistRevertPreview = ({
  originMsgId,
  commit,
  draftHash,
}: GistRevertPreviewProps): UiNode => {
  const revertMsg = Option.getOrElse(
    Option.fromNullishOr(commit.revertMessage),
    () => `Revert to v${commit.version}`,
  );

  const renderedBody = Option.getOrElse(
    Option.fromNullishOr(commit.renderedBody),
    () => commit.formattedText,
  );

  return (
    <Container accentColor={GistConstants.ACCENT_PREVIEW}>
      <TextDisplay>
        <Format heading={3}>{`Revert Preview — ${commit.title}`}</Format>
        {"\nTarget: "}
        <Format bold>{`v${commit.version}`}</Format>
        {" ("}
        <Format code>{commit.hash}</Format>
        {") -> new commit on HEAD "}
        <Format bold>{`v${commit.headVersion}`}</Format>
        {" ("}
        <Format code>{commit.headHash}</Format>
        {")\nMessage: "}
        <Format code>{revertMsg}</Format>
        {` | Expires after ${GistConstants.EPHEMERAL_TTL_MINUTES} minutes.`}
      </TextDisplay>
      <TextDisplay>{renderedBody}</TextDisplay>
      <Separator divider spacing="small" />
      <ActionRow>
        <Button
          style="success"
          customId={ActionLinks.gist.commitButton(
            originMsgId,
            decodeCommitHash(commit.headHash),
            decodeDraftHash(draftHash),
          )}
          label="Commit"
        />
        <Button
          style="secondary"
          customId={ActionLinks.gist.diffButton(
            originMsgId,
            decodeCommitHash(commit.headHash),
            decodeDraftHash(draftHash),
          )}
          label="Diff"
        />
      </ActionRow>
      <File url={`attachment://${GistConstants.DRAFT_FILENAME}`} spoiler />
    </Container>
  );
};

export interface GistLogPageProps {
  readonly originMsgId: string;
  readonly log: LogPage;
  readonly includeAnchorFile?: boolean;
}

export const GistLogPage = ({
  originMsgId,
  log,
  includeAnchorFile = false,
}: GistLogPageProps): UiNode => (
  <Container accentColor={GistConstants.ACCENT_INFO}>
    <TextDisplay>{log.formattedText}</TextDisplay>
    <Separator divider spacing="small" />
    {log.entries.length > 0 && (
      <ActionRow>
        <StringSelect customId={ActionLinks.gist.logSelect()} placeholder="Inspect a commit...">
          {Arr.map(log.entries, (entry) => (
            <SelectOption
              label={`v${entry.version} (${entry.hash}) — ${entry.message}`.slice(0, 100)}
              value={`${originMsgId}:${entry.version}`}
              description={`by ${entry.authorName} (+${entry.added}/-${entry.removed})`.slice(
                0,
                100,
              )}
            />
          ))}
        </StringSelect>
      </ActionRow>
    )}
    <ActionRow>
      <Button
        style="secondary"
        customId={ActionLinks.gist.logPage(originMsgId, Math.max(0, log.page - 1))}
        label="Previous"
        disabled={log.page <= 0}
      />
      <Button
        style="secondary"
        customId={ActionLinks.gist.logPage(originMsgId, log.page + 1)}
        label="Next"
        disabled={log.page + 1 >= log.totalPages}
      />
    </ActionRow>
    {includeAnchorFile && <File url={`attachment://${GistConstants.ANCHOR_FILENAME}`} spoiler />}
  </Container>
);

export interface GistCommitInspectorProps {
  readonly originMsgId: string;
  readonly commit: CommitInspect;
  readonly includeAnchorFile?: boolean;
}

export const GistCommitInspector = ({
  originMsgId,
  commit,
  includeAnchorFile = false,
}: GistCommitInspectorProps): UiNode => (
  <Container accentColor={GistConstants.ACCENT_INFO}>
    <TextDisplay>{commit.formattedText}</TextDisplay>
    <Separator divider spacing="small" />
    <ActionRow>
      <Button
        style="secondary"
        customId={ActionLinks.gist.logAction(
          originMsgId,
          decodePositiveVersion(commit.version),
          "snap",
        )}
        label="View Snapshot"
      />
      <Button
        style="secondary"
        customId={ActionLinks.gist.logAction(
          originMsgId,
          decodePositiveVersion(commit.version),
          "dprev",
        )}
        label="Diff vs Prev"
        disabled={commit.version <= 1}
      />
      <Button
        style="secondary"
        customId={ActionLinks.gist.logAction(
          originMsgId,
          decodePositiveVersion(commit.version),
          "dhead",
        )}
        label="Diff vs HEAD"
        disabled={commit.version === commit.headVersion}
      />
      <Button
        style="primary"
        customId={ActionLinks.gist.logAction(
          originMsgId,
          decodePositiveVersion(commit.version),
          "rev",
        )}
        label={`Revert to v${commit.version}`}
      />
      <Button
        style="secondary"
        customId={ActionLinks.gist.logAction(
          originMsgId,
          decodePositiveVersion(commit.version),
          "frk",
        )}
        label={`Fork at v${commit.version}`}
      />
    </ActionRow>
    {includeAnchorFile && <File url={`attachment://${GistConstants.ANCHOR_FILENAME}`} spoiler />}
  </Container>
);

export interface GistNoticeProps {
  readonly heading: string;
  readonly body: string;
  readonly accentColor?: number;
}

export const GistNotice = ({
  heading,
  body,
  accentColor = GistConstants.ACCENT_INFO,
}: GistNoticeProps): UiNode => (
  <Container accentColor={accentColor}>
    <TextDisplay>
      <Format heading={3}>{heading}</Format>
    </TextDisplay>
    <TextDisplay>{body}</TextDisplay>
  </Container>
);

export interface GistCodeNoticeProps {
  readonly heading: string;
  readonly lang: string;
  readonly code: string;
  readonly accentColor?: number;
}

export const GistCodeNotice = ({
  heading,
  lang,
  code,
  accentColor = GistConstants.ACCENT_INFO,
}: GistCodeNoticeProps): UiNode => (
  <Container accentColor={accentColor}>
    <TextDisplay>
      <Format heading={3}>{heading}</Format>
    </TextDisplay>
    <TextDisplay>
      <CodeBlock language={lang}>{code}</CodeBlock>
    </TextDisplay>
  </Container>
);

export interface GistDiffViewProps {
  readonly diff: DiffInspect;
}

export const GistDiffView = ({ diff }: GistDiffViewProps): UiNode => (
  <Container accentColor={GistConstants.ACCENT_INFO}>
    <TextDisplay>
      <Format heading={3}>
        {"Diff against "}
        <Format code>{diff.baseHash}</Format>
        {" ("}
        <Format code>{`+${diff.added} -${diff.removed}`}</Format>
        {")"}
        {diff.headMoved && (
          <>
            {" — HEAD is now "}
            <Format code>{diff.headHash}</Format>
          </>
        )}
      </Format>
    </TextDisplay>
    <TextDisplay>
      <CodeBlock language="diff">{diff.diffText}</CodeBlock>
    </TextDisplay>
  </Container>
);

export interface GistMetadataViewProps {
  readonly meta: MetadataInspect;
}

export const GistMetadataView = ({ meta }: GistMetadataViewProps): UiNode => (
  <Container accentColor={GistConstants.ACCENT_INFO}>
    <TextDisplay>
      <Format heading={3}>
        {`Metadata — ${meta.title} (`}
        <Format code>{meta.ext}</Format>
        {")"}
      </Format>
    </TextDisplay>
    <TextDisplay>{meta.formattedText}</TextDisplay>
  </Container>
);

export const GistHelpCard = (): UiNode => (
  <Container accentColor={GistConstants.ACCENT_INFO}>
    <TextDisplay>
      <Format heading={3}>Gist — Collaborative Version-Controlled Gists</Format>
    </TextDisplay>
    <TextDisplay>
      <Format bold>Commands</Format>
      {"\n- "}
      <Format code>/gist new</Format>
      {" — Initializes an empty staging card ("}
      <Format code>git init</Format>
      {"). Use "}
      <Format bold>Edit</Format>
      {" and "}
      <Format bold>Settings</Format>
      {
        " to configure content, title, syntax extension, deadline, editors, and policy, preview your "
      }
      <Format bold>Diff</Format>
      {", then click "}
      <Format bold>Commit</Format>
      {" to publish.\n- "}
      <Format code>{"/gist fork <message_url> [depth]"}</Format>
      {" — Clones an existing gist as your own with "}
      <Format code>full</Format>
      {" history (default) or "}
      <Format code>shallow</Format>
      {" ("}
      <Format code>depth=1</Format>
      {", latest commit only). In DMs or User-Install servers, use "}
      <Format bold>Inspect & Tools → Fork</Format>
      {" directly on the card.\n- "}
      <Format code>/gist help</Format>
      {" — Shows this private guide."}
    </TextDisplay>
    <Separator divider spacing="small" />
    <TextDisplay>
      <Format bold>Gist Policy & Card Controls</Format>
      {"\n- "}
      <Format bold>Editable</Format>
      {
        " — Controls whether new commits are allowed. Creators and moderators can toggle this anytime in "
      }
      <Format bold>Setting</Format>
      {".\n- "}
      <Format bold>Spoiler</Format>
      {" — Hides public card content behind a private "}
      <Format bold>Reveal</Format>
      {" button. Set during creation and "}
      <Format bold>cannot be changed afterward</Format>
      {" (also preserved on forks).\n- "}
      <Format bold>Update / Log / Setting / Repost</Format>
      {" — Propose edits with live diff previews, browse commit history/snapshots/reverts (or "}
      <Format bold>Fork at vN</Format>
      {
        " directly from any historical commit), manage permissions, or repost a fresh copy of the card.\n- "
      }
      <Format bold>Inspect & Tools</Format>
      {" — View line-numbered "}
      <Format bold>Advance View</Format>
      {", line-by-line "}
      <Format bold>Blame</Format>
      {", "}
      <Format bold>Metadata</Format>
      {", mobile-friendly "}
      <Format bold>Copy Raw Source</Format>
      {", or "}
      <Format bold>Fork</Format>
      {"."}
    </TextDisplay>
    <Separator divider spacing="small" />
    <TextDisplay>
      <Format bold>Privacy & Zero-Storage Guarantee</Format>
      {"\nThis bot stores "}
      <Format bold>zero</Format>
      {
        " gist data on any external server. No database, KV, D1, R2, or Durable Object persistent storage is used.\n- All gist content, commit history, and metadata live exclusively inside the "
      }
      <Format code>history.gistcord</Format>
      {" file attached to your Discord message (and temporary "}
      <Format code>init.gistcord</Format>
      {" / "}
      <Format code>draft.gistcord</Format>
      {
        " files on ephemeral previews).\n- The Cloudflare Worker only processes bytes in memory during each interaction. An in-memory Durable Object lock is used solely to serialize concurrent edits and holds no persistent state."
      }
    </TextDisplay>
  </Container>
);

export const GistHelpMessage = (): UiNode => (
  <Message ephemeral>
    <GistHelpCard />
  </Message>
);
