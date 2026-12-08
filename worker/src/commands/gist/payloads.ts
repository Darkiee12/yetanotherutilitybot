import { Array as Arr, Match, Option, Result, Schema } from "effect";
import { Components, EmbedBuilder, ModalBuilder } from "effecord/builders";
import { InteractionResponse } from "effecord/interactions";
import {
  type ContainerChildComponent,
  type Embed,
  type MessageComponent,
  type SelectDefaultValue,
  type SelectOption,
} from "effecord/model/message";
import { RoleId } from "effecord/model/role";
import { UserId } from "effecord/model/user";
import type {
  CreateInteractionResponseBody,
  EditMessageBody,
  EditWebhookMessageBody,
  ExecuteWebhookBody,
  UploadFile,
} from "effecord/rest";
import { DiscordConstants } from "@/shared/constants";
import { DiscordClient } from "@/shared/discord";
import { GistConstants } from "./constants";
import { CustomId } from "./custom-id";
import type { InitDraftState, Principal } from "./domain";
import { GistSurface } from "./surface";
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
} from "./wasm";

const utf8Encoder = new TextEncoder();

const DEADLINE_OPTIONS: readonly [
  SelectOption,
  SelectOption,
  SelectOption,
  SelectOption,
  SelectOption,
] = [
  Components.selectOption({
    label: "Unlimited",
    value: "unlimited",
    description: "No edit deadline",
  }),
  Components.selectOption({ label: "1 Hour", value: "1h", description: "Lock edits after 1 hour" }),
  Components.selectOption({
    label: "24 Hours",
    value: "24h",
    description: "Lock edits after 24 hours",
  }),
  Components.selectOption({ label: "7 Days", value: "7d", description: "Lock edits after 7 days" }),
  Components.selectOption({
    label: "30 Days",
    value: "30d",
    description: "Lock edits after 30 days",
  }),
];

const buildDmEditorOptions = (onlyMeDefault: boolean): readonly [SelectOption, SelectOption] => [
  Components.selectOption({
    label: "Everyone in this chat",
    value: GistConstants.DM_EDITORS_EVERYONE,
    description: "Anyone in this DM or group chat can edit",
    default: !onlyMeDefault,
  }),
  Components.selectOption({
    label: "Only Me (Read-Only)",
    value: GistConstants.DM_EDITORS_ONLY_ME,
    description: "Only you can edit; others can view and inspect",
    default: onlyMeDefault,
  }),
];

const TOOL_OPTIONS: readonly [
  SelectOption,
  SelectOption,
  SelectOption,
  SelectOption,
  SelectOption,
  SelectOption,
] = [
  Components.selectOption({
    label: "Advance View",
    value: "adv",
    description: "Line-numbered view of HEAD",
  }),
  Components.selectOption({
    label: "Blame",
    value: "blm",
    description: "Line-by-line authorship history",
  }),
  Components.selectOption({
    label: "Metadata",
    value: "meta",
    description: "Stats, permissions, and top contributors",
  }),
  Components.selectOption({
    label: "Copy Raw Source",
    value: "raw",
    description: "V1 mobile-copyable source and file download",
  }),
  Components.selectOption({
    label: "Fork (Full History)",
    value: "fork_full",
    description: "Clone this gist with all commits as your own",
  }),
  Components.selectOption({
    label: "Fork (Latest Only)",
    value: "fork_shallow",
    description: "Shallow fork (depth=1) from latest commit only",
  }),
];

const decodeUserId = Schema.decodeSync(UserId);
const decodeRoleId = Schema.decodeSync(RoleId);

const toSelectDefaultValue = (principal: Principal): SelectDefaultValue =>
  Match.value(principal.kind).pipe(
    Match.when("user", () => Components.userDefaultValue(decodeUserId(principal.id))),
    Match.when("role", () => Components.roleDefaultValue(decodeRoleId(principal.id))),
    Match.exhaustive,
  );

const buildContainer = (
  children: ReadonlyArray<ContainerChildComponent>,
  accentColor: number,
): MessageComponent => Result.getOrThrow(Components.containerOf(children, { accentColor }));

const wrapCodeblock = (lang: string, text: string): string => {
  const escaped = text.replaceAll("```", "`\u200b``");

  return `\`\`\`${lang}\n${escaped}\n\`\`\``;
};

const publicCard = (card: CardRender): MessageComponent => {
  const updateBtn = Components.primaryButton({
    customId: CustomId.encodeUpdateButton(),
    label: "Update",
    disabled: card.isReadOnly,
  });

  const logBtn = Components.secondaryButton({
    customId: CustomId.encodeLogPage(0),
    label: "Log",
  });

  const settingBtn = Components.secondaryButton({
    customId: CustomId.encodeSettingButton(),
    label: "Setting",
  });

  const repostBtn = Components.secondaryButton({
    customId: CustomId.encodeRepostButton(),
    label: "Repost",
  });

  const buttonRow = card.spoiler
    ? Components.actionRow([
        updateBtn,
        Components.secondaryButton({
          customId: CustomId.encodeRevealButton(),
          label: "Reveal",
        }),
        logBtn,
        settingBtn,
        repostBtn,
      ])
    : Components.actionRow([updateBtn, logBtn, settingBtn, repostBtn]);

  return buildContainer(
    [
      Components.textDisplay(card.headerText),
      Components.textDisplay(card.bodyText),
      Components.smallSeparator({ divider: true }),
      buttonRow,
      Components.actionRow(
        Components.stringSelect({
          customId: CustomId.encodeToolSelect(),
          placeholder: "Inspect & Tools...",
          options: TOOL_OPTIONS,
        }),
      ),
      Components.file(Components.attachmentMedia(GistConstants.HISTORY_FILENAME), {
        spoiler: true,
      }),
    ],
    GistConstants.ACCENT_PUBLIC_CARD,
  );
};

const publicCardReplyBody = (card: CardRender): CreateInteractionResponseBody =>
  InteractionResponse.reply({
    components: [publicCard(card)],
    componentsV2: true,
    allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
  });

const publicCardPatchBody = (card: CardRender): EditMessageBody => ({
  components: [publicCard(card)],
  flags: DiscordConstants.FLAG_COMPONENTS_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
  attachments: [],
});

const publicCardWebhookPatchBody = (card: CardRender): EditWebhookMessageBody => ({
  components: [publicCard(card)],
  flags: DiscordConstants.FLAG_COMPONENTS_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
  attachments: [],
});

const publicCardInPlacePatchBody = (card: CardRender): EditWebhookMessageBody => ({
  components: [publicCard(card)],
  flags: DiscordConstants.FLAG_COMPONENTS_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
});

const formatDeadlineChoiceLabel = (choice: Option.Option<string>): string =>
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

const initCardComponents = (state: InitDraftState): ReadonlyArray<MessageComponent> => {
  const extLabel = Option.fromNullishOr(state.ext).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrElse(() => GistConstants.DEFAULT_EXT),
  );

  const hasContent = state.content.length > 0;
  const policyParts: Array<string> = [state.editable ? "Editable" : "Read-only"];

  if (state.spoiler) {
    policyParts.push("Spoiler");
  }

  const deadlineLabel = formatDeadlineChoiceLabel(Option.fromNullishOr(state.deadlineChoice));

  const editorsLabel =
    state.allowedEditors.length === 0 ? "Anyone" : `${state.allowedEditors.length} selected`;

  const defaultCommitMsg = `Create ${state.title}.${extLabel}`;

  const commitMsg = Option.fromNullishOr(state.commitMessage).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrElse(() => defaultCommitMsg),
  );

  const statusLine = hasContent
    ? `Message: \`${commitMsg}\` | Ready to commit. Expires after ${GistConstants.EPHEMERAL_TTL_MINUTES} minutes.`
    : "Initialized empty gist (`git init`). Click **Edit** to add content or **Settings** to configure.";

  const header = [
    `### New Gist — ${state.title} (\`${extLabel}\`)`,
    `Policy: **${policyParts.join(", ")}** | Deadline: **${deadlineLabel}** | Editors: **${editorsLabel}**`,
    statusLine,
  ].join("\n");

  const body = hasContent
    ? state.spoiler
      ? `${wrapCodeblock(extLabel, state.content)}\n-# Spoiler policy enabled — content will be hidden behind a **Reveal** button once committed.`
      : wrapCodeblock(extLabel, state.content)
    : "*(empty — no commits yet)*";

  const accent = hasContent ? GistConstants.ACCENT_PREVIEW : GistConstants.ACCENT_INFO;

  return [
    buildContainer(
      [
        Components.textDisplay(header),
        Components.textDisplay(body),
        Components.smallSeparator({ divider: true }),
        Components.actionRow([
          Components.successButton({
            customId: CustomId.encodeInitCommitButton(),
            label: "Commit",
            disabled: !hasContent,
          }),
          Components.secondaryButton({
            customId: CustomId.encodeInitDiffButton(),
            label: "Diff",
            disabled: !hasContent,
          }),
          Components.primaryButton({
            customId: CustomId.encodeInitEditButton(),
            label: "Edit",
          }),
          Components.secondaryButton({
            customId: CustomId.encodeInitSettingButton(),
            label: "Settings",
          }),
        ]),
        Components.file(Components.attachmentMedia(GistConstants.INIT_FILENAME), {
          spoiler: true,
        }),
      ],
      accent,
    ),
  ];
};

const initCardReplyBody = (state: InitDraftState): CreateInteractionResponseBody =>
  InteractionResponse.ephemeral({
    components: initCardComponents(state),
    componentsV2: true,
    allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
  });

const initEditModal = (state: InitDraftState): CreateInteractionResponseBody => {
  const extLabel = Option.fromNullishOr(state.ext).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrElse(() => GistConstants.DEFAULT_EXT),
  );

  const modalTitle = `Edit ${state.title}`.slice(0, 45);

  const contentInput =
    state.content.length > 0
      ? Components.paragraphTextInput({
          customId: GistConstants.MODAL_FIELD_CONTENT,
          required: true,
          maxLength: GistConstants.MAX_CONTENT_CHARS,
          value: state.content,
        })
      : Components.paragraphTextInput({
          customId: GistConstants.MODAL_FIELD_CONTENT,
          required: true,
          maxLength: GistConstants.MAX_CONTENT_CHARS,
          placeholder: "Paste or write your gist content...",
        });

  const messageValue = Option.fromNullishOr(state.commitMessage).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
  );

  const messageInput = Option.match(messageValue, {
    onNone: () =>
      Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_MESSAGE,
        required: false,
        maxLength: GistConstants.MAX_COMMIT_MSG_CHARS,
        placeholder: `Create ${state.title}.${extLabel}`,
      }),
    onSome: (val) =>
      Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_MESSAGE,
        required: false,
        maxLength: GistConstants.MAX_COMMIT_MSG_CHARS,
        value: val,
      }),
  });

  const modal = ModalBuilder.empty()
    .customId(CustomId.encodeInitEditModal())
    .title(modalTitle)
    .label({
      label: "Content",
      component: contentInput,
    })
    .label({
      label: "Commit Message",
      component: messageInput,
    });

  return InteractionResponse.modal(modal);
};

const initSettingsModal = (
  state: InitDraftState,
  surface: GistSurface,
): CreateInteractionResponseBody => {
  const editorsSlot = GistSurface.$match(surface, {
    Guild: () => {
      const defaultValues = Arr.map(state.allowedEditors, toSelectDefaultValue);

      const mentionableOptions =
        defaultValues.length > 0
          ? {
              customId: GistConstants.MODAL_FIELD_EDITORS,
              required: false,
              minValues: 0,
              maxValues: GistConstants.MAX_ALLOWED_EDITORS,
              defaultValues,
            }
          : {
              customId: GistConstants.MODAL_FIELD_EDITORS,
              required: false,
              minValues: 0,
              maxValues: GistConstants.MAX_ALLOWED_EDITORS,
              placeholder: "Leave empty to allow anyone",
            };

      return {
        label: "Allowed Editors",
        description: "Optional users or roles permitted to edit",
        component: Components.mentionableSelect(mentionableOptions),
      };
    },
    DirectMessage: () => ({
      label: "Allowed Editors",
      description: "Choose who can edit this gist in this chat",
      component: Components.stringSelect({
        customId: GistConstants.MODAL_FIELD_EDITORS,
        required: false,
        placeholder: "Everyone in this chat",
        options: buildDmEditorOptions(state.allowedEditors.length > 0),
      }),
    }),
  });

  const extInput = Option.match(
    Option.fromNullishOr(state.ext).pipe(
      Option.map((s) => s.trim()),
      Option.filter((s) => s.length > 0),
    ),
    {
      onNone: () =>
        Components.shortTextInput({
          customId: GistConstants.MODAL_FIELD_EXT,
          required: false,
          maxLength: GistConstants.MAX_EXT_CHARS,
          placeholder: "txt, ts, rs, py, md...",
        }),
      onSome: (val) =>
        Components.shortTextInput({
          customId: GistConstants.MODAL_FIELD_EXT,
          required: false,
          maxLength: GistConstants.MAX_EXT_CHARS,
          value: val,
        }),
    },
  );

  const modal = ModalBuilder.empty()
    .customId(CustomId.encodeInitSettingModal())
    .title("New Gist Settings")
    .label({
      label: "Title",
      component: Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_TITLE,
        required: true,
        maxLength: GistConstants.MAX_TITLE_CHARS,
        value: state.title,
      }),
    })
    .label(editorsSlot)
    .label({
      label: "Extension",
      description: "Language tag for syntax highlighting",
      component: extInput,
    })
    .label({
      label: "Edit Deadline",
      component: Components.stringSelect({
        customId: GistConstants.MODAL_FIELD_DEADLINE,
        required: false,
        placeholder: formatDeadlineChoiceLabel(Option.fromNullishOr(state.deadlineChoice)),
        options: DEADLINE_OPTIONS,
      }),
    })
    .label({
      label: "Gist Policy",
      description: "Spoiler cannot be changed after creation",
      component: Components.checkboxGroup({
        customId: GistConstants.MODAL_FIELD_POLICY,
        required: false,
        minValues: 0,
        maxValues: 2,
        options: [
          Components.checkboxOption({
            label: "Editable",
            value: GistConstants.POLICY_EDITABLE,
            description: "Allow updates and commits to this gist",
            default: state.editable,
          }),
          Components.checkboxOption({
            label: "Spoiler",
            value: GistConstants.POLICY_SPOILER,
            description: "Hide content behind a Reveal button (immutable)",
            default: state.spoiler,
          }),
        ],
      }),
    });

  return InteractionResponse.modal(modal);
};

const newModal = (surface: GistSurface): CreateInteractionResponseBody => {
  const editorsSlot = GistSurface.$match(surface, {
    Guild: () => ({
      label: "Allowed Editors",
      description: "Optional users or roles permitted to edit",
      component: Components.mentionableSelect({
        customId: GistConstants.MODAL_FIELD_EDITORS,
        required: false,
        minValues: 0,
        maxValues: GistConstants.MAX_ALLOWED_EDITORS,
        placeholder: "Leave empty to allow anyone",
      }),
    }),
    DirectMessage: () => ({
      label: "Allowed Editors",
      description: "Choose who can edit this gist in this chat",
      component: Components.stringSelect({
        customId: GistConstants.MODAL_FIELD_EDITORS,
        required: false,
        placeholder: "Everyone in this chat",
        options: buildDmEditorOptions(false),
      }),
    }),
  });

  const modal = ModalBuilder.empty()
    .customId(CustomId.encodeNew())
    .title("Create New Gist")
    .label({
      label: "Title",
      component: Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_TITLE,
        required: true,
        maxLength: GistConstants.MAX_TITLE_CHARS,
        placeholder: "e.g. Deploy Checklist",
      }),
    })
    .label(editorsSlot)
    .label({
      label: "Extension",
      description: "Language tag for syntax highlighting",
      component: Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_EXT,
        required: false,
        maxLength: GistConstants.MAX_EXT_CHARS,
        placeholder: "txt, ts, rs, py, md...",
      }),
    })
    .label({
      label: "Edit Deadline",
      component: Components.stringSelect({
        customId: GistConstants.MODAL_FIELD_DEADLINE,
        required: false,
        placeholder: "Unlimited",
        options: DEADLINE_OPTIONS,
      }),
    })
    .label({
      label: "Content",
      component: Components.paragraphTextInput({
        customId: GistConstants.MODAL_FIELD_CONTENT,
        required: true,
        maxLength: GistConstants.MAX_CONTENT_CHARS,
        placeholder: "Paste or write your gist content...",
      }),
    });

  return InteractionResponse.modal(modal);
};

const updateModal = (params: {
  readonly originMsgId: string;
  readonly baseHash: string;
  readonly title: string;
  readonly content: string;
  readonly defaultMessage: string;
  readonly isEditAgain?: boolean;
}): CreateInteractionResponseBody => {
  const modalTitle = `Update ${params.title}`.slice(0, 45);

  const customId =
    params.isEditAgain === true
      ? CustomId.encodeEditAgainModal(params.originMsgId, params.baseHash)
      : CustomId.encodeUpdateModal(params.originMsgId, params.baseHash);

  const modal = ModalBuilder.empty()
    .customId(customId)
    .title(modalTitle)
    .label({
      label: "Content",
      component: Components.paragraphTextInput({
        customId: GistConstants.MODAL_FIELD_CONTENT,
        required: true,
        maxLength: GistConstants.MAX_CONTENT_CHARS,
        value: params.content,
      }),
    })
    .label({
      label: "Commit Message",
      component: Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_MESSAGE,
        required: false,
        maxLength: GistConstants.MAX_COMMIT_MSG_CHARS,
        value: params.defaultMessage,
        placeholder: "Describe your change",
      }),
    });

  return InteractionResponse.modal(modal);
};

const settingsModal = (
  originMsgId: string,
  head: HeadModal,
  surface: GistSurface,
): CreateInteractionResponseBody => {
  const editorsSlot = GistSurface.$match(surface, {
    Guild: () => {
      const defaultValues = Arr.map(head.allowedEditors, toSelectDefaultValue);

      const mentionableOptions =
        defaultValues.length > 0
          ? {
              customId: GistConstants.MODAL_FIELD_EDITORS,
              required: false,
              minValues: 0,
              maxValues: GistConstants.MAX_ALLOWED_EDITORS,
              defaultValues,
            }
          : {
              customId: GistConstants.MODAL_FIELD_EDITORS,
              required: false,
              minValues: 0,
              maxValues: GistConstants.MAX_ALLOWED_EDITORS,
              placeholder: "Leave empty to allow anyone",
            };

      return {
        label: "Allowed Editors",
        description: "Users or roles permitted to edit this gist",
        component: Components.mentionableSelect(mentionableOptions),
      };
    },
    DirectMessage: () => ({
      label: "Allowed Editors",
      description: "Choose who can edit this gist in this chat",
      component: Components.stringSelect({
        customId: GistConstants.MODAL_FIELD_EDITORS,
        required: false,
        placeholder: "Everyone in this chat",
        options: buildDmEditorOptions(head.allowedEditors.length > 0),
      }),
    }),
  });

  const modal = ModalBuilder.empty()
    .customId(CustomId.encodeSettingModal(originMsgId))
    .title("Gist Settings")
    .label({
      label: "Title",
      component: Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_TITLE,
        required: true,
        maxLength: GistConstants.MAX_TITLE_CHARS,
        value: head.title,
      }),
    })
    .label(editorsSlot)
    .label({
      label: "Extension",
      component: Components.shortTextInput({
        customId: GistConstants.MODAL_FIELD_EXT,
        required: false,
        maxLength: GistConstants.MAX_EXT_CHARS,
        value: head.ext,
      }),
    })
    .label({
      label: "Edit Deadline",
      component: Components.stringSelect({
        customId: GistConstants.MODAL_FIELD_DEADLINE,
        required: false,
        placeholder: "Keep current deadline",
        options: DEADLINE_OPTIONS,
      }),
    })
    .label({
      label: "Gist Policy",
      description: head.spoiler
        ? "Spoiler is locked on and cannot be changed"
        : "Toggle whether this gist accepts edits",
      component: Components.checkboxGroup({
        customId: GistConstants.MODAL_FIELD_POLICY,
        required: false,
        minValues: 0,
        maxValues: 1,
        options: [
          Components.checkboxOption({
            label: "Editable",
            value: GistConstants.POLICY_EDITABLE,
            description: "Allow updates and commits to this gist",
            default: head.editable,
          }),
        ],
      }),
    });

  return InteractionResponse.modal(modal);
};

const draftPreviewComponents = (
  originMsgId: string,
  draft: PrepareDraftResult,
): ReadonlyArray<MessageComponent> => {
  const warningLine = draft.headMoved
    ? `\n**Warning:** HEAD moved from \`${draft.baseHash}\` to \`${draft.headHash}\` (v${draft.headVersion}) while you were editing. Committing will report a stale conflict without overwriting newer edits.`
    : "";

  const header = [
    `### Draft Preview — ${draft.title}`,
    `Message: \`${draft.commitMessage}\` | Diff: \`+${draft.added} -${draft.removed}\` | Base: \`${draft.baseHash}\``,
    `Ephemeral draft expires after ${GistConstants.EPHEMERAL_TTL_MINUTES} minutes.${warningLine}`,
  ].join("\n");

  const accent = draft.headMoved ? GistConstants.ACCENT_WARNING : GistConstants.ACCENT_PREVIEW;

  return [
    buildContainer(
      [
        Components.textDisplay(header),
        Components.textDisplay(draft.renderedBody),
        Components.smallSeparator({ divider: true }),
        Components.actionRow([
          Components.successButton({
            customId: CustomId.encodeCommit(originMsgId, draft.baseHash, draft.draftHash),
            label: "Commit",
          }),
          Components.secondaryButton({
            customId: CustomId.encodeDiff(originMsgId, draft.baseHash, draft.draftHash),
            label: "Diff",
          }),
          Components.primaryButton({
            customId: CustomId.encodeEditAgain(originMsgId, draft.baseHash, draft.draftHash),
            label: "Edit Again",
          }),
        ]),
        Components.file(Components.attachmentMedia(GistConstants.DRAFT_FILENAME), {
          spoiler: true,
        }),
      ],
      accent,
    ),
  ];
};

const revertPreviewComponents = (
  originMsgId: string,
  commit: CommitInspect,
  draftHash: string,
): ReadonlyArray<MessageComponent> => {
  const revertMsg = Option.fromNullishOr(commit.revertMessage).pipe(
    Option.getOrElse(() => `Revert to v${commit.version}`),
  );

  const renderedBody = Option.fromNullishOr(commit.renderedBody).pipe(
    Option.getOrElse(() => commit.formattedText),
  );

  const header = [
    `### Revert Preview — ${commit.title}`,
    `Target: **v${commit.version}** (\`${commit.hash}\`) -> new commit on HEAD **v${commit.headVersion}** (\`${commit.headHash}\`)`,
    `Message: \`${revertMsg}\` | Expires after ${GistConstants.EPHEMERAL_TTL_MINUTES} minutes.`,
  ].join("\n");

  return [
    buildContainer(
      [
        Components.textDisplay(header),
        Components.textDisplay(renderedBody),
        Components.smallSeparator({ divider: true }),
        Components.actionRow([
          Components.successButton({
            customId: CustomId.encodeCommit(originMsgId, commit.headHash, draftHash),
            label: "Commit",
          }),
          Components.secondaryButton({
            customId: CustomId.encodeDiff(originMsgId, commit.headHash, draftHash),
            label: "Diff",
          }),
        ]),
        Components.file(Components.attachmentMedia(GistConstants.DRAFT_FILENAME), {
          spoiler: true,
        }),
      ],
      GistConstants.ACCENT_PREVIEW,
    ),
  ];
};

const logPageComponents = (
  originMsgId: string,
  log: LogPage,
  includeAnchorFile: boolean = false,
): ReadonlyArray<MessageComponent> => {
  const selectOptions: ReadonlyArray<SelectOption> = Arr.map(log.entries, (entry) =>
    Components.selectOption({
      label: `v${entry.version} (${entry.hash}) — ${entry.message}`.slice(0, 100),
      value: `${originMsgId}:${entry.version}`,
      description: `by ${entry.authorName} (+${entry.added}/-${entry.removed})`.slice(0, 100),
    }),
  );

  const prevDisabled = log.page <= 0;
  const nextDisabled = log.page + 1 >= log.totalPages;

  const children: Array<ContainerChildComponent> = [
    Components.textDisplay(log.formattedText),
    Components.smallSeparator({ divider: true }),
  ];

  if (selectOptions.length > 0) {
    const select = Result.getOrThrow(
      Components.stringSelectOf({
        customId: CustomId.encodeLogSelect(),
        placeholder: "Inspect a commit...",
        options: selectOptions,
      }),
    );

    children.push(Components.actionRow(select));
  }

  children.push(
    Components.actionRow([
      Components.secondaryButton({
        customId: CustomId.encodeLogPage(Math.max(0, log.page - 1), originMsgId),
        label: "Previous",
        disabled: prevDisabled,
      }),
      Components.secondaryButton({
        customId: CustomId.encodeLogPage(log.page + 1, originMsgId),
        label: "Next",
        disabled: nextDisabled,
      }),
    ]),
  );

  if (includeAnchorFile) {
    children.push(
      Components.file(Components.attachmentMedia(GistConstants.ANCHOR_FILENAME), {
        spoiler: true,
      }),
    );
  }

  return [buildContainer(children, GistConstants.ACCENT_INFO)];
};

const commitInspectorComponents = (
  originMsgId: string,
  commit: CommitInspect,
  includeAnchorFile: boolean = false,
): ReadonlyArray<MessageComponent> => {
  const children: Array<ContainerChildComponent> = [
    Components.textDisplay(commit.formattedText),
    Components.smallSeparator({ divider: true }),
    Components.actionRow([
      Components.secondaryButton({
        customId: CustomId.encodeLogAction(originMsgId, commit.version, "snap"),
        label: "View Snapshot",
      }),
      Components.secondaryButton({
        customId: CustomId.encodeLogAction(originMsgId, commit.version, "dprev"),
        label: "Diff vs Prev",
        disabled: commit.version <= 1,
      }),
      Components.secondaryButton({
        customId: CustomId.encodeLogAction(originMsgId, commit.version, "dhead"),
        label: "Diff vs HEAD",
        disabled: commit.version === commit.headVersion,
      }),
      Components.primaryButton({
        customId: CustomId.encodeLogAction(originMsgId, commit.version, "rev"),
        label: `Revert to v${commit.version}`,
      }),
      Components.secondaryButton({
        customId: CustomId.encodeLogAction(originMsgId, commit.version, "frk"),
        label: `Fork at v${commit.version}`,
      }),
    ]),
  ];

  if (includeAnchorFile) {
    children.push(
      Components.file(Components.attachmentMedia(GistConstants.ANCHOR_FILENAME), {
        spoiler: true,
      }),
    );
  }

  return [buildContainer(children, GistConstants.ACCENT_INFO)];
};

const ephemeralNoticeComponents = (
  heading: string,
  body: string,
  accentColor: number = GistConstants.ACCENT_INFO,
): ReadonlyArray<MessageComponent> => [
  buildContainer(
    [Components.textDisplay(`### ${heading}`), Components.textDisplay(body)],
    accentColor,
  ),
];

const helpComponents = (): ReadonlyArray<MessageComponent> => [
  buildContainer(
    [
      Components.textDisplay("### Gist — Collaborative Version-Controlled Gists"),
      Components.textDisplay(
        [
          "**Commands**",
          "- `/gist new` — Initializes an empty staging card (`git init`). Use **Edit** and **Settings** to configure content, title, syntax extension, deadline, editors, and policy, preview your **Diff**, then click **Commit** to publish.",
          "- `/gist fork <message_url> [depth]` — Clones an existing gist as your own with `full` history (default) or `shallow` (`depth=1`, latest commit only). In DMs or User-Install servers, use **Inspect & Tools → Fork** directly on the card.",
          "- `/gist help` — Shows this private guide.",
        ].join("\n"),
      ),
      Components.smallSeparator({ divider: true }),
      Components.textDisplay(
        [
          "**Gist Policy & Card Controls**",
          "- **Editable** — Controls whether new commits are allowed. Creators and moderators can toggle this anytime in **Setting**.",
          "- **Spoiler** — Hides public card content behind a private **Reveal** button. Set during creation and **cannot be changed afterward** (also preserved on forks).",
          "- **Update / Log / Setting / Repost** — Propose edits with live diff previews, browse commit history/snapshots/reverts (or **Fork at vN** directly from any historical commit), manage permissions, or repost a fresh copy of the card.",
          "- **Inspect & Tools** — View line-numbered **Advance View**, line-by-line **Blame**, **Metadata**, mobile-friendly **Copy Raw Source**, or **Fork**.",
        ].join("\n"),
      ),
      Components.smallSeparator({ divider: true }),
      Components.textDisplay(
        [
          "**Privacy & Zero-Storage Guarantee**",
          "This bot stores **zero** gist data on any external server. No database, KV, D1, R2, or Durable Object persistent storage is used.",
          "- All gist content, commit history, and metadata live exclusively inside the `history.gistcord` file attached to your Discord message (and temporary `init.gistcord` / `draft.gistcord` files on ephemeral previews).",
          "- The Cloudflare Worker only processes bytes in memory during each interaction. An in-memory Durable Object lock is used solely to serialize concurrent edits and holds no persistent state.",
        ].join("\n"),
      ),
    ],
    GistConstants.ACCENT_INFO,
  ),
];

export interface EmbedWithFilesPayload {
  readonly embeds: ReadonlyArray<Embed>;
  readonly files: ReadonlyArray<UploadFile>;
}

const rawSourceV1 = (view: FormattedView): EmbedWithFilesPayload => {
  const safeBase = view.title.replace(/[^a-zA-Z0-9._-]+/gu, "_").slice(0, 64) || "gist";
  const filename = `${safeBase}.${view.ext}`;

  const embed = EmbedBuilder.empty()
    .title(`${view.title} (v${view.version} · ${view.hash})`)
    .description(view.rawContent.slice(0, 4096))
    .color(GistConstants.ACCENT_INFO)
    .footer({ text: `Raw source attached as ${filename}` })
    .build();

  return {
    embeds: [embed],
    files: [
      DiscordClient.makeUploadFile(filename, utf8Encoder.encode(view.rawContent), "text/plain"),
    ],
  };
};

const overflowV1 = (params: {
  readonly title: string;
  readonly summary: string;
  readonly filename: string;
  readonly text: string;
  readonly accentColor?: number;
}): EmbedWithFilesPayload => {
  const embed = EmbedBuilder.empty()
    .title(params.title)
    .description(params.summary)
    .color(
      Option.getOrElse(Option.fromUndefinedOr(params.accentColor), () => GistConstants.ACCENT_INFO),
    )
    .build();

  return {
    embeds: [embed],
    files: [
      DiscordClient.makeUploadFile(params.filename, utf8Encoder.encode(params.text), "text/plain"),
    ],
  };
};

const staleConflictV1 = (conflict: StaleConflict): EmbedWithFilesPayload => {
  const summary = [
    `HEAD moved from \`${conflict.expectedHash}\` to **v${conflict.headVersion}** (\`${conflict.headHash}\`) by <@${conflict.headAuthorId}> \`${conflict.headAuthorName}@${conflict.headAuthorId}\`.`,
    "Your draft was NOT applied so newer edits were preserved.",
    conflict.inlineOk
      ? `Your unsaved draft is attached and shown below:\n\`\`\`${conflict.ext}\n${conflict.unsavedContent}\n\`\`\``
      : "Your full unsaved draft is attached below as a downloadable file.",
  ].join("\n\n");

  return overflowV1({
    title: `Stale Conflict — ${conflict.title}`,
    summary: summary.slice(0, 4096),
    filename: `unsaved-draft.${conflict.ext}`,
    text: conflict.unsavedContent,
    accentColor: GistConstants.ACCENT_ERROR,
  });
};

const anchorExpiredV1 = (params: {
  readonly unsavedContent: string;
  readonly unsavedMessage: string;
  readonly inlineOk: boolean;
}): EmbedWithFilesPayload => {
  const summary = [
    `The ${GistConstants.EPHEMERAL_TTL_MINUTES}-minute preview window expired before this commit was saved.`,
    "Click **Update** on the public gist again and paste your edits below so nothing is lost.",
    `Commit message: \`${params.unsavedMessage}\``,
    params.inlineOk
      ? `Your unsaved draft is attached and shown below:\n\`\`\`txt\n${params.unsavedContent}\n\`\`\``
      : "Your full unsaved draft is attached below as `unsaved-draft.txt`.",
  ].join("\n\n");

  return overflowV1({
    title: "Preview Window Expired",
    summary: summary.slice(0, 4096),
    filename: "unsaved-draft.txt",
    text: params.unsavedContent,
    accentColor: GistConstants.ACCENT_WARNING,
  });
};

const diffResponseComponents = (diff: DiffInspect): ReadonlyArray<MessageComponent> => {
  const header = `Diff against \`${diff.baseHash}\` (\`+${diff.added} -${diff.removed}\`)${
    diff.headMoved ? ` — HEAD is now \`${diff.headHash}\`` : ""
  }`;

  return ephemeralNoticeComponents(
    header,
    wrapCodeblock("diff", diff.diffText),
    GistConstants.ACCENT_INFO,
  );
};

const metadataResponseComponents = (meta: MetadataInspect): ReadonlyArray<MessageComponent> =>
  ephemeralNoticeComponents(
    `Metadata — ${meta.title} (\`${meta.ext}\`)`,
    meta.formattedText,
    GistConstants.ACCENT_INFO,
  );

const webhookPatchV2Body = (
  components: ReadonlyArray<MessageComponent>,
  clearAttachments: boolean = false,
): EditWebhookMessageBody =>
  clearAttachments
    ? {
        components,
        flags: DiscordConstants.FLAG_EPHEMERAL_V2,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
        attachments: [],
      }
    : {
        components,
        flags: DiscordConstants.FLAG_EPHEMERAL_V2,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
      };

const webhookPatchV1Body = (
  embeds: ReadonlyArray<Embed>,
  clearAttachments: boolean = false,
): EditWebhookMessageBody =>
  clearAttachments
    ? {
        embeds,
        flags: DiscordConstants.FLAG_EPHEMERAL,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
        attachments: [],
      }
    : {
        embeds,
        flags: DiscordConstants.FLAG_EPHEMERAL,
        allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
      };

const followupV2Body = (components: ReadonlyArray<MessageComponent>): ExecuteWebhookBody => ({
  components,
  flags: DiscordConstants.FLAG_EPHEMERAL_V2,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
});

const followupV1Body = (embeds: ReadonlyArray<Embed>): ExecuteWebhookBody => ({
  embeds,
  flags: DiscordConstants.FLAG_EPHEMERAL,
  allowedMentions: DiscordConstants.ALLOWED_MENTIONS_NONE,
});

export const GistPayloads = {
  publicCard,
  publicCardReplyBody,
  publicCardPatchBody,
  publicCardWebhookPatchBody,
  publicCardInPlacePatchBody,
  initCardComponents,
  initCardReplyBody,
  initEditModal,
  initSettingsModal,
  newModal,
  updateModal,
  settingsModal,
  draftPreviewComponents,
  revertPreviewComponents,
  logPageComponents,
  commitInspectorComponents,
  ephemeralNoticeComponents,
  helpComponents,
  rawSourceV1,
  overflowV1,
  staleConflictV1,
  anchorExpiredV1,
  wrapCodeblock,
  diffResponseComponents,
  metadataResponseComponents,
  webhookPatchV2Body,
  webhookPatchV1Body,
  followupV2Body,
  followupV1Body,
} as const;
