import { Action, Command, CommandGroup, CommandOption, Invocation, Plugin } from "conducord";
import { Effect, Option } from "effect";
import { ApplicationIntegrationType } from "effecord/model/application";
import { InteractionContextType } from "effecord/model/interaction";
import { ComponentType } from "effecord/model/message";
import { YaubEnv } from "@/context";
import { GistConstants } from "./constants";
import { GistActionCodecs, GistActionIds } from "./custom-id";
import { CommitHandlers } from "./handlers/commit";
import { HandlerContext } from "./handlers/context";
import { CreateHandlers } from "./handlers/create";
import { EditHandlers } from "./handlers/edit";
import { ForkHandlers } from "./handlers/fork";
import { HelpHandlers } from "./handlers/help";
import { LogHandlers } from "./handlers/log";
import { SettingsHandlers } from "./handlers/settings";
import { ToolHandlers } from "./handlers/tools";
import { GistTransport } from "./transport";
import { GistCore } from "./wasm";

const resolveTransportAckPolicy = (invocation: Invocation) =>
  Effect.gen(function* () {
    const { env } = yield* YaubEnv;

    if (
      !Invocation.$is("ComponentInvocation")(invocation) &&
      !Invocation.$is("ModalInvocation")(invocation)
    ) {
      return "DeferEphemeral" as const;
    }

    const transport = GistTransport.resolve(invocation.interaction, env.DISCORD_APPLICATION_ID);

    return GistTransport.$is("WebhookAnchor")(transport)
      ? ("DeferUpdate" as const)
      : ("DeferEphemeral" as const);
  });

const gistNewCommand = Command.make({
  name: GistConstants.SUBCOMMAND_NEW,
  description: "Initialize a new collaborative version-controlled gist",
  ackPolicy: "Immediate",
  handler: ({ invocation }) => CreateHandlers.handleNewCommand(invocation.interaction),
});

const gistForkCommand = Command.make({
  name: GistConstants.SUBCOMMAND_FORK,
  description: "Fork an existing gist from a Discord message URL",
  ackPolicy: "Immediate",
  options: {
    message_url: CommandOption.string({
      description: "Discord message URL of the gist to fork",
      required: true,
    }),
    depth: CommandOption.string({
      description: "History depth to copy (default: full)",
      required: false,
      choices: [
        { name: "Full History (all commits)", value: "full" },
        { name: "Latest Only (shallow, depth=1)", value: "shallow" },
      ],
    }),
  },
  handler: ({ invocation, options }) =>
    ForkHandlers.handleForkCommand(invocation.interaction, options.message_url, options.depth),
});

const gistHelpCommand = Command.make({
  name: GistConstants.SUBCOMMAND_HELP,
  description: "Learn how /gist works, policies, controls, and zero-storage privacy",
  ackPolicy: "Immediate",
  handler: () => HelpHandlers.handleHelpCommand(),
});

const gistCommandGroup = CommandGroup.make({
  name: GistConstants.COMMAND_NAME,
  description: "Create and manage collaborative version-controlled gists",
  integrationTypes: [
    ApplicationIntegrationType.enums.GuildInstall,
    ApplicationIntegrationType.enums.UserInstall,
  ],
  contexts: [
    InteractionContextType.enums.Guild,
    InteractionContextType.enums.BotDm,
    InteractionContextType.enums.PrivateChannel,
  ],
  subcommands: [gistNewCommand, gistForkCommand, gistHelpCommand],
});

const newModalAction = Action.modal({
  id: GistActionIds.NewModal,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleNewModalSubmit(interaction),
});

const initEditButtonAction = Action.button({
  id: GistActionIds.InitEditButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleInitEditButton(interaction),
});

const initEditModalAction = Action.modal({
  id: GistActionIds.InitEditModal,
  ackPolicy: "DeferUpdate",
  handler: ({ interaction }) => CreateHandlers.handleInitEditModalSubmit(interaction),
});

const initSettingButtonAction = Action.button({
  id: GistActionIds.InitSettingButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleInitSettingButton(interaction),
});

const initSettingModalAction = Action.modal({
  id: GistActionIds.InitSettingModal,
  ackPolicy: "DeferUpdate",
  handler: ({ interaction }) => CreateHandlers.handleInitSettingModalSubmit(interaction),
});

const initDiffButtonAction = Action.button({
  id: GistActionIds.InitDiffButton,
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => CreateHandlers.handleInitDiffButton(interaction),
});

const initCommitButtonAction = Action.button({
  id: GistActionIds.InitCommitButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleInitCommitButton(interaction),
});

const revealButtonAction = Action.button({
  id: GistActionIds.RevealButton,
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => ForkHandlers.handleRevealButton(interaction),
});

const repostButtonAction = Action.button({
  id: GistActionIds.RepostButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => ForkHandlers.handleRepostButton(interaction),
});

const updateButtonAction = Action.button({
  id: GistActionIds.UpdateButton,
  ackPolicy: (invocation) =>
    Effect.gen(function* () {
      if (!Invocation.$is("ComponentInvocation")(invocation)) {
        return "Immediate" as const;
      }

      const { fetcher } = yield* YaubEnv;
      const message = yield* HandlerContext.extractMessage(invocation.interaction);
      const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
      const head = yield* GistCore.readHeadForModal(raw);
      const deadlineOpt = Option.fromNullishOr(head.deadline);

      if (head.editable && Option.exists(deadlineOpt, (d) => HandlerContext.nowUnixSec() > d)) {
        return "DeferUpdate" as const;
      }

      return "Immediate" as const;
    }).pipe(Effect.orElseSucceed(() => "Immediate" as const)),
  handler: ({ interaction }) => EditHandlers.handleUpdateButton(interaction),
});

const updateModalAction = Action.modal({
  id: GistActionIds.UpdateModal,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [originMsgId, baseHash] }) =>
    EditHandlers.handleUpdateModalSubmit(interaction, originMsgId, baseHash),
});

const editAgainModalAction = Action.modal({
  id: GistActionIds.EditAgainModal,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash],
  ackPolicy: "DeferUpdate",
  handler: ({ interaction, params: [originMsgId, baseHash] }) =>
    EditHandlers.handleEditAgainModalSubmit(interaction, originMsgId, baseHash),
});

const editAgainButtonAction = Action.button({
  id: GistActionIds.EditAgain,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "Immediate",
  handler: ({ interaction, params: [originMsgId, baseHash, draftHash] }) =>
    EditHandlers.handleEditAgainButton(interaction, originMsgId, baseHash, draftHash),
});

const diffButtonAction = Action.button({
  id: GistActionIds.Diff,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId] }) =>
    EditHandlers.handleDiffButton(interaction, originMsgId),
});

const commitButtonAction = Action.button({
  id: GistActionIds.Commit,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId, , draftHash] }) =>
    CommitHandlers.handleCommitButton(interaction, originMsgId, draftHash),
});

const logOpenButtonAction = Action.button({
  id: GistActionIds.LogOpen,
  params: [GistActionCodecs.NonNegativeInt],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [page] }) => LogHandlers.handleLogOpenButton(interaction, page),
});

const logPageButtonAction = Action.button({
  id: GistActionIds.LogPage,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.NonNegativeInt],
  ackPolicy: "DeferUpdate",
  handler: ({ interaction, params: [originMsgId, page] }) =>
    LogHandlers.handleLogPageButton(interaction, originMsgId, page),
});

const logSelectAction = Action.select({
  id: GistActionIds.LogSelect,
  kind: "string",
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => LogHandlers.handleLogSelect(interaction),
});

const logActionButtonAction = Action.button({
  id: GistActionIds.LogAction,
  params: [
    GistActionCodecs.Snowflake,
    GistActionCodecs.PositiveVersion,
    GistActionCodecs.LogCommitOp,
  ],
  ackPolicy: (invocation) =>
    Effect.succeed(
      Invocation.$is("ComponentInvocation")(invocation) && invocation.rawParams[2] === "frk"
        ? ("Immediate" as const)
        : ("DeferEphemeral" as const),
    ),
  handler: ({ interaction, params: [originMsgId, version, op] }) =>
    LogHandlers.handleLogActionButton(interaction, originMsgId, version, op),
});

const toolSelectAction = Action.select({
  id: GistActionIds.ToolSelect,
  kind: "string",
  ackPolicy: (invocation) => {
    if (
      Invocation.$is("ComponentInvocation")(invocation) &&
      invocation.interaction.data.componentType === ComponentType.enums.StringSelect
    ) {
      const selected = invocation.interaction.data.values[0];

      if (selected === "adv" || selected === "blm" || selected === "meta" || selected === "raw") {
        return Effect.succeed("DeferEphemeral" as const);
      }
    }

    return Effect.succeed("Immediate" as const);
  },
  handler: ({ interaction, values }) => ToolHandlers.handleToolSelect(interaction, values),
});

const settingButtonAction = Action.button({
  id: GistActionIds.SettingButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => SettingsHandlers.handleSettingButton(interaction),
});

const settingModalAction = Action.modal({
  id: GistActionIds.SettingModal,
  params: [GistActionCodecs.Snowflake],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [originMsgId] }) =>
    SettingsHandlers.handleSettingModalSubmit(interaction, originMsgId),
});

export const GistPlugin = Plugin.make({
  name: GistConstants.COMMAND_NAME,
  routes: [
    gistCommandGroup,
    newModalAction,
    initEditButtonAction,
    initEditModalAction,
    initSettingButtonAction,
    initSettingModalAction,
    initDiffButtonAction,
    initCommitButtonAction,
    revealButtonAction,
    repostButtonAction,
    updateButtonAction,
    updateModalAction,
    editAgainModalAction,
    editAgainButtonAction,
    diffButtonAction,
    commitButtonAction,
    logOpenButtonAction,
    logPageButtonAction,
    logSelectAction,
    logActionButtonAction,
    toolSelectAction,
    settingButtonAction,
    settingModalAction,
  ],
});
