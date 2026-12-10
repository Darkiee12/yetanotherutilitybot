import { Data, Option, Redacted, Schema } from "effect";
import {
  type ContextualInteraction,
  InteractionContextType,
  interactionAppPermissions,
  interactionChannelId,
  interactionContext,
  interactionOwners,
} from "effecord/model/interaction";
import type { PermissionFlag, PermissionFlags } from "effecord/model/permission";

export type GistTransport = Data.TaggedEnum<{
  readonly BotChannel: {
    readonly channelId: string;
  };
  readonly WebhookAnchor: {
    readonly applicationId: string;
    readonly rawToken: string;
  };
}>;

const TransportEnum = Data.taggedEnum<GistTransport>();

export const LockTransportSchema = Schema.Union([
  Schema.TaggedStruct("BotChannel", {
    channelId: Schema.String,
  }),
  Schema.TaggedStruct("WebhookAnchor", {
    applicationId: Schema.String,
    encryptedAnchor: Schema.Array(Schema.Finite),
  }),
]);

export type LockTransport = typeof LockTransportSchema.Type;

export const LockTransport = Data.taggedEnum<LockTransport>();

const hasPermission = (permsOpt: Option.Option<PermissionFlags>, flag: PermissionFlag): boolean =>
  Option.exists(permsOpt, (perms) => perms.has("Administrator") || perms.has(flag));

const hasGuildAuth = (interaction: ContextualInteraction): boolean => {
  const isGuildCtx = Option.exists(
    interactionContext(interaction),
    (ctx) => ctx === InteractionContextType.enums.Guild,
  );

  if (!isGuildCtx) {
    return false;
  }

  return Option.isSome(interactionOwners(interaction).guildInstall);
};

const hasBotChannelReadPermissions = (interaction: ContextualInteraction): boolean => {
  const permsOpt = interactionAppPermissions(interaction);

  return hasPermission(permsOpt, "ViewChannel") && hasPermission(permsOpt, "ReadMessageHistory");
};

const resolve = (interaction: ContextualInteraction, applicationId: string): GistTransport => {
  const channelIdOpt = interactionChannelId(interaction).pipe(Option.map((id) => String(id)));

  if (
    hasGuildAuth(interaction) &&
    hasBotChannelReadPermissions(interaction) &&
    Option.isSome(channelIdOpt)
  ) {
    return TransportEnum.BotChannel({ channelId: channelIdOpt.value });
  }

  return TransportEnum.WebhookAnchor({
    applicationId,
    rawToken: Redacted.value(interaction.token),
  });
};

export const GistTransport = {
  BotChannel: TransportEnum.BotChannel,
  WebhookAnchor: TransportEnum.WebhookAnchor,
  $match: TransportEnum.$match,
  $is: TransportEnum.$is,
  hasGuildAuth,
  hasBotChannelReadPermissions,
  resolve,
} as const;
