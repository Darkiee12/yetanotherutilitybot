import { Array as Arr, Effect, Match, Option } from "effect";
import { ApplicationIntegrationType } from "effecord/model/application";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type ApplicationCommandInteraction,
  InteractionContextType,
  InteractionType,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "effecord/model/interaction";
import type { CreateApplicationCommandBody } from "effecord/rest";
import type { FeatureDispatchContext, FeatureModule, FeatureResponse } from "@/registry";
import { GistConstants } from "./constants";
import { CustomId, ParsedCustomId } from "./custom-id";
import { CommitHandlers } from "./handlers/commit";
import { HandlerContext } from "./handlers/context";
import { CreateHandlers } from "./handlers/create";
import { EditHandlers } from "./handlers/edit";
import { LogHandlers } from "./handlers/log";
import { SettingsHandlers } from "./handlers/settings";
import { ToolHandlers } from "./handlers/tools";

const GIST_COMMAND_DEFINITION: CreateApplicationCommandBody = {
  name: GistConstants.COMMAND_NAME,
  type: ApplicationCommandType.enums.ChatInput,
  description: "Collaborative version-controlled gists inside Discord",
  integrationTypes: [ApplicationIntegrationType.enums.GuildInstall],
  contexts: [InteractionContextType.enums.Guild],
  options: [
    {
      name: GistConstants.SUBCOMMAND_NEW,
      type: ApplicationCommandOptionType.enums.SubCommand,
      description: "Create a new collaborative gist in this channel",
    },
  ],
};

const dispatchSlashCommand = (
  interaction: ApplicationCommandInteraction,
): Effect.Effect<FeatureResponse> => {
  const subcommandOpt =
    interaction.data.type === ApplicationCommandType.enums.ChatInput
      ? Option.fromUndefinedOr(interaction.data.options).pipe(
          Option.flatMap((opts) => Arr.head(opts)),
          Option.map((opt) => opt.name),
        )
      : Option.none<string>();

  return Option.match(subcommandOpt, {
    onNone: () =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError(
          "Unknown Command",
          "Use `/gist new` to create a gist.",
        ),
      ),
    onSome: (sub) =>
      sub === GistConstants.SUBCOMMAND_NEW
        ? CreateHandlers.handleNewCommand(interaction)
        : Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Unknown Subcommand",
              `Unsupported subcommand: ${sub}`,
            ),
          ),
  });
};

const dispatchComponent = (
  ctx: FeatureDispatchContext,
  interaction: MessageComponentInteraction,
): Effect.Effect<FeatureResponse> =>
  Option.match(CustomId.parse(interaction.data.customId), {
    onNone: () =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError("Invalid Action", "Unrecognized gist component ID."),
      ),
    onSome: (parsed) =>
      ParsedCustomId.$match(parsed, {
        UpdateButton: () => EditHandlers.handleUpdateButton(ctx, interaction),
        EditAgain: ({ originMsgId, baseHash, draftHash }) =>
          EditHandlers.handleEditAgainButton(ctx, interaction, originMsgId, baseHash, draftHash),
        Diff: ({ originMsgId }) => EditHandlers.handleDiffButton(ctx, interaction, originMsgId),
        Commit: ({ originMsgId, draftHash }) =>
          CommitHandlers.handleCommitButton(ctx, interaction, originMsgId, draftHash),
        LogPage: ({ page }) => LogHandlers.handleLogPageButton(ctx, interaction, page),
        LogSelect: () => LogHandlers.handleLogSelect(ctx, interaction),
        LogAction: ({ originMsgId, version, op }) =>
          LogHandlers.handleLogActionButton(ctx, interaction, originMsgId, version, op),
        ToolSelect: () => ToolHandlers.handleToolSelect(ctx, interaction),
        SettingButton: () => SettingsHandlers.handleSettingButton(ctx, interaction),
        NewModal: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Action",
              "Unexpected modal ID on component.",
            ),
          ),
        UpdateModal: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Action",
              "Unexpected modal ID on component.",
            ),
          ),
        SettingModal: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Action",
              "Unexpected modal ID on component.",
            ),
          ),
      }),
  });

const dispatchModal = (
  ctx: FeatureDispatchContext,
  interaction: ModalSubmitInteraction,
): Effect.Effect<FeatureResponse> =>
  Option.match(CustomId.parse(interaction.data.customId), {
    onNone: () =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError("Invalid Modal", "Unrecognized gist modal ID."),
      ),
    onSome: (parsed) =>
      ParsedCustomId.$match(parsed, {
        NewModal: () => CreateHandlers.handleNewModalSubmit(ctx, interaction),
        UpdateModal: ({ originMsgId, baseHash }) =>
          EditHandlers.handleUpdateModalSubmit(ctx, interaction, originMsgId, baseHash),
        SettingModal: ({ originMsgId }) =>
          SettingsHandlers.handleSettingModalSubmit(ctx, interaction, originMsgId),
        UpdateButton: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        EditAgain: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        Diff: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        Commit: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        LogPage: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        LogSelect: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        LogAction: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        ToolSelect: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
        SettingButton: () =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Invalid Modal",
              "Unexpected component ID on modal.",
            ),
          ),
      }),
  });

const handle = (ctx: FeatureDispatchContext): Effect.Effect<FeatureResponse> =>
  Match.value(ctx.interaction).pipe(
    Match.when({ type: InteractionType.enums.ApplicationCommand }, (cmd) =>
      dispatchSlashCommand(cmd),
    ),
    Match.when({ type: InteractionType.enums.MessageComponent }, (comp) =>
      dispatchComponent(ctx, comp),
    ),
    Match.when({ type: InteractionType.enums.ModalSubmit }, (modal) => dispatchModal(ctx, modal)),
    Match.orElse(() =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError("Unsupported", "Unsupported interaction type."),
      ),
    ),
  );

export const GistFeature: FeatureModule = {
  name: GistConstants.COMMAND_NAME,
  customIdPrefix: GistConstants.CUSTOM_ID_PREFIX,
  commands: [GIST_COMMAND_DEFINITION],
  handle,
};
