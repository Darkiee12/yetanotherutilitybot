import { Embed, EmbedDescription, EmbedFooter } from "conducord/ui";
import type { UiNode } from "conducord/ui";
import { GistConstants } from "@/features/gist/constants";
import type { FormattedView } from "@/features/gist/wasm";

export interface GistRawSourceEmbedProps {
  readonly view: FormattedView;
  readonly filename: string;
}

export const GistRawSourceEmbed = ({ view, filename }: GistRawSourceEmbedProps): UiNode => (
  <Embed
    title={`${view.title} (v${view.version} · ${view.hash})`}
    color={GistConstants.ACCENT_INFO}
  >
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
