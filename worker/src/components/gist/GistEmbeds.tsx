import { CodeBlock, Embed, EmbedDescription, EmbedFooter, EmbedTitle, Format } from "conducord/ui";
import type { UiNode } from "conducord/ui";
import { GistConstants } from "@/features/gist/constants";
import type { FormattedView, StaleConflict } from "@/features/gist/wasm";

export interface GistRawSourceEmbedProps {
  readonly view: FormattedView;
  readonly filename: string;
}

export const GistRawSourceEmbed = ({ view, filename }: GistRawSourceEmbedProps): UiNode => (
  <Embed color={GistConstants.ACCENT_INFO}>
    <EmbedTitle>
      {view.title} (v{view.version} · <Format code>{view.hash}</Format>)
    </EmbedTitle>
    <EmbedDescription>{view.rawContent.slice(0, 4096)}</EmbedDescription>
    <EmbedFooter text={`Raw source attached as ${filename}`} />
  </Embed>
);

export interface GistOverflowEmbedProps {
  readonly title: string;
  readonly summary: string;
  readonly accentColor?: number;
}

export const GistOverflowEmbed = ({
  title,
  summary,
  accentColor = GistConstants.ACCENT_INFO,
}: GistOverflowEmbedProps): UiNode => (
  <Embed title={title} color={accentColor}>
    <EmbedDescription>{summary.slice(0, 4096)}</EmbedDescription>
  </Embed>
);

export interface GistStaleConflictEmbedProps {
  readonly conflict: StaleConflict;
}

export const GistStaleConflictEmbed = ({ conflict }: GistStaleConflictEmbedProps): UiNode => (
  <Embed title={`Stale Conflict — ${conflict.title}`} color={GistConstants.ACCENT_ERROR}>
    <EmbedDescription>
      {"HEAD moved from "}
      <Format code>{conflict.expectedHash}</Format>
      {" to "}
      <Format bold>{`v${conflict.headVersion}`}</Format>
      {" ("}
      <Format code>{conflict.headHash}</Format>
      {`) by <@${conflict.headAuthorId}> `}
      <Format code>{`${conflict.headAuthorName}@${conflict.headAuthorId}`}</Format>
      {".\n\nYour draft was NOT applied so newer edits were preserved.\n\n"}
      {conflict.inlineOk ? (
        <>
          {"Your unsaved draft is attached and shown below:\n"}
          <CodeBlock language={conflict.ext}>{conflict.unsavedContent}</CodeBlock>
        </>
      ) : (
        "Your full unsaved draft is attached below as a downloadable file."
      )}
    </EmbedDescription>
  </Embed>
);

export interface GistAnchorExpiredEmbedProps {
  readonly unsavedContent: string;
  readonly unsavedMessage: string;
  readonly inlineOk: boolean;
}

export const GistAnchorExpiredEmbed = ({
  unsavedContent,
  unsavedMessage,
  inlineOk,
}: GistAnchorExpiredEmbedProps): UiNode => (
  <Embed title="Preview Window Expired" color={GistConstants.ACCENT_WARNING}>
    <EmbedDescription>
      {`The ${GistConstants.EPHEMERAL_TTL_MINUTES}-minute preview window expired before this commit was saved.\n\nClick `}
      <Format bold>Update</Format>
      {
        " on the public gist again and paste your edits below so nothing is lost.\n\nCommit message: "
      }
      <Format code>{unsavedMessage}</Format>
      {"\n\n"}
      {inlineOk ? (
        <>
          {"Your unsaved draft is attached and shown below:\n"}
          <CodeBlock language="txt">{unsavedContent}</CodeBlock>
        </>
      ) : (
        <>
          {"Your full unsaved draft is attached below as "}
          <Format code>unsaved-draft.txt</Format>
          {"."}
        </>
      )}
    </EmbedDescription>
  </Embed>
);
