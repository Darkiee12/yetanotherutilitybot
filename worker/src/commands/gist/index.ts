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
import type {
  CommandScope,
  FeatureDispatchContext,
  FeatureModule,
  FeatureResponse,
} from "@/registry";
import { GistConstants } from "./constants";
import { CustomId, ParsedCustomId } from "./custom-id";
import { CommitHandlers } from "./handlers/commit";
import { HandlerContext } from "./handlers/context";
import { CreateHandlers } from "./handlers/create";
import { EditHandlers } from "./handlers/edit";
import { ForkHandlers } from "./handlers/fork";
import { HelpHandlers } from "./handlers/help";
import { LogHandlers } from "./handlers/log";
import { SettingsHandlers } from "./handlers/settings";
import { ToolHandlers } from "./handlers/tools";

const GIST_COMMAND_SCOPE: CommandScope = {
  integrationTypes: [
    ApplicationIntegrationType.enums.GuildInstall,
    ApplicationIntegrationType.enums.UserInstall,
  ],
  contexts: [
    InteractionContextType.enums.Guild,
    InteractionContextType.enums.BotDm,
    InteractionContextType.enums.PrivateChannel,
  ],
};

const GIST_COMMAND_DEFINITION: CreateApplicationCommandBody = {
  name: GistConstants.COMMAND_NAME,
  type: ApplicationCommandType.enums.ChatInput,
  description: "Collaborative version-controlled gists inside Discord",
  integrationTypes: GIST_COMMAND_SCOPE.integrationTypes,
  contexts: GIST_COMMAND_SCOPE.contexts,
  options: [
    {
      name: GistConstants.SUBCOMMAND_NEW,
      type: ApplicationCommandOptionType.enums.SubCommand,
      description: "Initialize a new collaborative gist with staging preview",
    },
    {
      name: GistConstants.SUBCOMMAND_FORK,
      type: ApplicationCommandOptionType.enums.SubCommand,
      description: "Fork an existing gist from a Discord message URL",
      options: [
        {
          name: GistConstants.OPTION_MESSAGE_URL,
          type: ApplicationCommandOptionType.enums.String,
          description: "Discord message URL of the gist to fork",
          required: true,
        },
        {
          name: GistConstants.OPTION_DEPTH,
          type: ApplicationCommandOptionType.enums.String,
          description: "History depth to copy (default: full)",
          required: false,
          choices: [
            { name: "Full History (all commits)", value: "full" },
            { name: "Latest Commit Only (depth=1)", value: "shallow" },
          ],
        },
      ],
    },
    {
      name: GistConstants.SUBCOMMAND_HELP,
      type: ApplicationCommandOptionType.enums.SubCommand,
      description: "Show how /gist works and our zero-storage privacy guarantee",
    },
  ],
};

const dispatchSlashCommand = (
  ctx: FeatureDispatchContext,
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
          "Use `/gist new`, `/gist fork`, or `/gist help`.",
        ),
      ),
    onSome: (sub) =>
      Match.value(sub).pipe(
        Match.when(GistConstants.SUBCOMMAND_NEW, () =>
          CreateHandlers.handleNewCommand(interaction),
        ),
        Match.when(GistConstants.SUBCOMMAND_FORK, () =>
          ForkHandlers.handleForkCommand(ctx, interaction),
        ),
        Match.when(GistConstants.SUBCOMMAND_HELP, () => HelpHandlers.handleHelpCommand()),
        Match.orElse(() =>
          Effect.succeed(
            HandlerContext.immediateEphemeralError(
              "Unknown Subcommand",
              `Unsupported subcommand: ${sub}`,
            ),
          ),
        ),
      ),
  });
};

const unexpectedModalOnComponent = (): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.immediateEphemeralError("Invalid Action", "Unexpected modal ID on component."),
  );

const unexpectedComponentOnModal = (): Effect.Effect<FeatureResponse> =>
  Effect.succeed(
    HandlerContext.immediateEphemeralError(
      "Invalid Modal",
      "Unexpected component ID on modal submit.",
    ),
  );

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
        InitEditButton: () => CreateHandlers.handleInitEditButton(ctx, interaction),
        InitSettingButton: () => CreateHandlers.handleInitSettingButton(ctx, interaction),
        InitDiffButton: () => CreateHandlers.handleInitDiffButton(ctx, interaction),
        InitCommitButton: () => CreateHandlers.handleInitCommitButton(ctx, interaction),
        RevealButton: () => ForkHandlers.handleRevealButton(ctx, interaction),
        RepostButton: () => ForkHandlers.handleRepostButton(ctx, interaction),
        UpdateButton: () => EditHandlers.handleUpdateButton(ctx, interaction),
        EditAgain: ({ originMsgId, baseHash, draftHash }) =>
          EditHandlers.handleEditAgainButton(ctx, interaction, originMsgId, baseHash, draftHash),
        Diff: ({ originMsgId }) => EditHandlers.handleDiffButton(ctx, interaction, originMsgId),
        Commit: ({ originMsgId, draftHash }) =>
          CommitHandlers.handleCommitButton(ctx, interaction, originMsgId, draftHash),
        LogPage: ({ page, originMsgId }) =>
          LogHandlers.handleLogPageButton(
            ctx,
            interaction,
            page,
            Option.fromNullishOr(originMsgId),
          ),
        LogSelect: () => LogHandlers.handleLogSelect(ctx, interaction),
        LogAction: ({ originMsgId, version, op }) =>
          LogHandlers.handleLogActionButton(ctx, interaction, originMsgId, version, op),
        ToolSelect: () => ToolHandlers.handleToolSelect(ctx, interaction),
        SettingButton: () => SettingsHandlers.handleSettingButton(ctx, interaction),
        NewModal: unexpectedModalOnComponent,
        InitEditModal: unexpectedModalOnComponent,
        InitSettingModal: unexpectedModalOnComponent,
        UpdateModal: unexpectedModalOnComponent,
        EditAgainModal: unexpectedModalOnComponent,
        SettingModal: unexpectedModalOnComponent,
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
        InitEditModal: () => CreateHandlers.handleInitEditModalSubmit(ctx, interaction),
        InitSettingModal: () => CreateHandlers.handleInitSettingModalSubmit(ctx, interaction),
        UpdateModal: ({ originMsgId, baseHash }) =>
          EditHandlers.handleUpdateModalSubmit(ctx, interaction, originMsgId, baseHash),
        EditAgainModal: ({ originMsgId, baseHash }) =>
          EditHandlers.handleEditAgainModalSubmit(ctx, interaction, originMsgId, baseHash),
        SettingModal: ({ originMsgId }) =>
          SettingsHandlers.handleSettingModalSubmit(ctx, interaction, originMsgId),
        InitEditButton: unexpectedComponentOnModal,
        InitSettingButton: unexpectedComponentOnModal,
        InitDiffButton: unexpectedComponentOnModal,
        InitCommitButton: unexpectedComponentOnModal,
        RevealButton: unexpectedComponentOnModal,
        RepostButton: unexpectedComponentOnModal,
        UpdateButton: unexpectedComponentOnModal,
        EditAgain: unexpectedComponentOnModal,
        Diff: unexpectedComponentOnModal,
        Commit: unexpectedComponentOnModal,
        LogPage: unexpectedComponentOnModal,
        LogSelect: unexpectedComponentOnModal,
        LogAction: unexpectedComponentOnModal,
        ToolSelect: unexpectedComponentOnModal,
        SettingButton: unexpectedComponentOnModal,
      }),
  });

const handle = (ctx: FeatureDispatchContext): Effect.Effect<FeatureResponse> =>
  Match.value(ctx.interaction).pipe(
    Match.when({ type: InteractionType.enums.ApplicationCommand }, (cmd) =>
      dispatchSlashCommand(ctx, cmd),
    ),
    Match.when({ type: InteractionType.enums.MessageComponent }, (comp) =>
      dispatchComponent(ctx, comp),
    ),
    Match.when({ type: InteractionType.enums.ModalSubmit }, (modal) => dispatchModal(ctx, modal)),
    Match.orElse(() =>
      Effect.succeed(
        HandlerContext.immediateEphemeralError(
          "Unsupported Interaction",
          "This interaction type is not supported by /gist.",
        ),
      ),
    ),
  );

export const GistFeature: FeatureModule = {
  name: GistConstants.COMMAND_NAME,
  customIdPrefix: GistConstants.CUSTOM_ID_PREFIX,
  scope: GIST_COMMAND_SCOPE,
  commands: [GIST_COMMAND_DEFINITION],
  handle,
};
