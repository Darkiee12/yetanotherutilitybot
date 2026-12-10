import { Embed, EmbedDescription, Message } from "conducord/ui";
import type { UiNode } from "conducord/ui";
import { ConvertConstants } from "@/features/convert/constants";
import { ConvertResult } from "@/features/convert/dispatch";

export interface ConvertMessageProps {
  readonly result: ConvertResult;
}

export const ConvertMessage = ({ result }: ConvertMessageProps): UiNode =>
  ConvertResult.$match(result, {
    Error: ({ title, description }) => (
      <Message ephemeral>
        <Embed title={title} color={ConvertConstants.EMBED_COLOR_ERROR}>
          <EmbedDescription>{description}</EmbedDescription>
        </Embed>
      </Message>
    ),
    Success: ({ title, description, isEphemeral, embedColor }) => (
      <Message ephemeral={isEphemeral}>
        <Embed title={title} color={embedColor ?? ConvertConstants.EMBED_COLOR_SUCCESS}>
          <EmbedDescription>{description}</EmbedDescription>
        </Embed>
      </Message>
    ),
  });
