import type { RenderableMessagePayload } from "conducord";
import { EmbedBuilder } from "effecord/builders";
import { ConvertConstants } from "@/features/convert/constants";

const error = (title: string, description: string): RenderableMessagePayload => ({
  embeds: [
    EmbedBuilder.make({
      title,
      description,
      color: ConvertConstants.EMBED_COLOR_ERROR,
    }),
  ],
  ephemeral: true,
});

const success = (
  title: string,
  description: string,
  isEphemeral: boolean,
  embedColor: number = ConvertConstants.EMBED_COLOR_SUCCESS,
): RenderableMessagePayload => ({
  embeds: [
    EmbedBuilder.make({
      title,
      description,
      color: embedColor,
    }),
  ],
  ephemeral: isEphemeral,
});

export const ConvertEmbeds = {
  error,
  success,
} as const;
