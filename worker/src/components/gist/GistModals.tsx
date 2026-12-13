import {
  CheckboxGroup,
  CheckboxGroupOption,
  DefaultValue,
  Label,
  Modal,
  ModalMentionableSelect,
  ModalStringSelect,
  ParagraphInput,
  SelectOption,
  ShortInput,
} from "conducord/ui";
import type { UiNode } from "conducord/ui";
import { Array as Arr, Match, Option, Result, Schema } from "effect";
import { RoleId } from "effecord/model/role";
import { UserId } from "effecord/model/user";
import { GistConstants } from "@/features/gist/constants";
import { ActionLinks } from "@/conducord.actions.gen";
import { CommitHash } from "@/features/gist/domain";
import type { InitDraftState, Principal } from "@/features/gist/domain";
import { GistSurface } from "@/features/gist/surface";
import type { HeadModal } from "@/features/gist/wasm";
import { formatDeadlineChoiceLabel } from "./GistCard";

const decodeUserIdOption = Schema.decodeUnknownOption(UserId);
const decodeRoleIdOption = Schema.decodeUnknownOption(RoleId);
const decodeCommitHash = Schema.decodeSync(CommitHash);

const renderPrincipalDefault = (principal: Principal): Result.Result<UiNode, undefined> =>
  Result.fromOption(
    Match.value(principal.kind).pipe(
      Match.when("user", () =>
        Option.map(decodeUserIdOption(principal.id), (id) => <DefaultValue type="user" id={id} />),
      ),
      Match.when("role", () =>
        Option.map(decodeRoleIdOption(principal.id), (id) => <DefaultValue type="role" id={id} />),
      ),
      Match.exhaustive,
    ),
    () => undefined,
  );

interface DeadlineSelectFieldProps {
  readonly placeholder: string;
}

const DeadlineSelectField = ({ placeholder }: DeadlineSelectFieldProps): UiNode => (
  <Label label="Edit Deadline">
    <ModalStringSelect
      field={GistConstants.MODAL_FIELD_DEADLINE}
      required={false}
      placeholder={placeholder}
    >
      <SelectOption label="Unlimited" value="unlimited" description="No edit deadline" />
      <SelectOption label="1 Hour" value="1h" description="Lock edits after 1 hour" />
      <SelectOption label="24 Hours" value="24h" description="Lock edits after 24 hours" />
      <SelectOption label="7 Days" value="7d" description="Lock edits after 7 days" />
      <SelectOption label="30 Days" value="30d" description="Lock edits after 30 days" />
    </ModalStringSelect>
  </Label>
);

interface AllowedEditorsFieldProps {
  readonly surface: GistSurface;
  readonly defaultEditors: ReadonlyArray<Principal>;
  readonly guildDescription: string;
}

const AllowedEditorsField = ({
  surface,
  defaultEditors,
  guildDescription,
}: AllowedEditorsFieldProps): UiNode =>
  GistSurface.$match(surface, {
    Guild: () => {
      const renderedDefaults = Arr.filterMap(
        Arr.take(defaultEditors, GistConstants.MAX_ALLOWED_EDITORS),
        renderPrincipalDefault,
      );

      return (
        <Label label="Allowed Editors" description={guildDescription}>
          {renderedDefaults.length > 0 ? (
            <ModalMentionableSelect
              field={GistConstants.MODAL_FIELD_EDITORS}
              required={false}
              minValues={0}
              maxValues={GistConstants.MAX_ALLOWED_EDITORS}
            >
              {renderedDefaults}
            </ModalMentionableSelect>
          ) : (
            <ModalMentionableSelect
              field={GistConstants.MODAL_FIELD_EDITORS}
              required={false}
              minValues={0}
              maxValues={GistConstants.MAX_ALLOWED_EDITORS}
              placeholder="Leave empty to allow anyone"
            />
          )}
        </Label>
      );
    },
    DirectMessage: () => (
      <Label label="Allowed Editors" description="Choose who can edit this gist in this chat">
        <ModalStringSelect
          field={GistConstants.MODAL_FIELD_EDITORS}
          required={false}
          placeholder="Everyone in this chat"
        >
          <SelectOption
            label="Everyone in this chat"
            value={GistConstants.DM_EDITORS_EVERYONE}
            description="Anyone in this DM or group chat can edit"
            default={defaultEditors.length === 0}
          />
          <SelectOption
            label="Only Me (Read-Only)"
            value={GistConstants.DM_EDITORS_ONLY_ME}
            description="Only you can edit; others can view and inspect"
            default={defaultEditors.length > 0}
          />
        </ModalStringSelect>
      </Label>
    ),
  });

export interface GistInitEditModalProps {
  readonly state: InitDraftState;
}

export const GistInitEditModal = ({ state }: GistInitEditModalProps): UiNode => {
  const extLabel = Option.fromNullishOr(state.ext).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrElse(() => GistConstants.DEFAULT_EXT),
  );

  const messageValue = Option.fromNullishOr(state.commitMessage).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrUndefined,
  );

  return (
    <Modal customId={ActionLinks.gist.initEditModal()} title={`Edit ${state.title}`.slice(0, 45)}>
      <Label label="Content">
        <ParagraphInput
          field={GistConstants.MODAL_FIELD_CONTENT}
          required
          maxLength={GistConstants.MAX_CONTENT_CHARS}
          value={state.content.length > 0 ? state.content : undefined}
          placeholder={state.content.length > 0 ? undefined : "Paste or write your gist content..."}
        />
      </Label>
      <Label label="Commit Message">
        <ShortInput
          field={GistConstants.MODAL_FIELD_MESSAGE}
          required={false}
          maxLength={GistConstants.MAX_COMMIT_MSG_CHARS}
          value={messageValue}
          placeholder={messageValue === undefined ? `Create ${state.title}.${extLabel}` : undefined}
        />
      </Label>
    </Modal>
  );
};

export interface GistInitSettingsModalProps {
  readonly state: InitDraftState;
  readonly surface: GistSurface;
}

export const GistInitSettingsModal = ({ state, surface }: GistInitSettingsModalProps): UiNode => {
  const extValue = Option.fromNullishOr(state.ext).pipe(
    Option.map((s) => s.trim()),
    Option.filter((s) => s.length > 0),
    Option.getOrUndefined,
  );

  return (
    <Modal customId={ActionLinks.gist.initSettingModal()} title="New Gist Settings">
      <Label label="Title">
        <ShortInput
          field={GistConstants.MODAL_FIELD_TITLE}
          required
          maxLength={GistConstants.MAX_TITLE_CHARS}
          value={state.title}
        />
      </Label>
      <AllowedEditorsField
        surface={surface}
        defaultEditors={state.allowedEditors}
        guildDescription="Optional users or roles permitted to edit"
      />
      <Label label="Extension" description="Language tag for syntax highlighting">
        <ShortInput
          field={GistConstants.MODAL_FIELD_EXT}
          required={false}
          maxLength={GistConstants.MAX_EXT_CHARS}
          value={extValue}
          placeholder={extValue === undefined ? "txt, ts, rs, py, md..." : undefined}
        />
      </Label>
      <DeadlineSelectField
        placeholder={formatDeadlineChoiceLabel(Option.fromNullishOr(state.deadlineChoice))}
      />
      <Label label="Gist Policy" description="Spoiler cannot be changed after creation">
        <CheckboxGroup
          field={GistConstants.MODAL_FIELD_POLICY}
          required={false}
          minValues={0}
          maxValues={2}
        >
          <CheckboxGroupOption
            label="Editable"
            value={GistConstants.POLICY_EDITABLE}
            description="Allow updates and commits to this gist"
            default={state.editable}
          />
          <CheckboxGroupOption
            label="Spoiler"
            value={GistConstants.POLICY_SPOILER}
            description="Hide content behind a Reveal button (immutable)"
            default={state.spoiler}
          />
        </CheckboxGroup>
      </Label>
    </Modal>
  );
};

export interface GistNewModalProps {
  readonly surface: GistSurface;
}

export const GistNewModal = ({ surface }: GistNewModalProps): UiNode => (
  <Modal customId={ActionLinks.gist.newModal()} title="Create New Gist">
    <Label label="Title">
      <ShortInput
        field={GistConstants.MODAL_FIELD_TITLE}
        required
        maxLength={GistConstants.MAX_TITLE_CHARS}
        placeholder="e.g. Deploy Checklist"
      />
    </Label>
    <AllowedEditorsField
      surface={surface}
      defaultEditors={[]}
      guildDescription="Optional users or roles permitted to edit"
    />
    <Label label="Extension" description="Language tag for syntax highlighting">
      <ShortInput
        field={GistConstants.MODAL_FIELD_EXT}
        required={false}
        maxLength={GistConstants.MAX_EXT_CHARS}
        placeholder="txt, ts, rs, py, md..."
      />
    </Label>
    <DeadlineSelectField placeholder="Unlimited" />
    <Label label="Content">
      <ParagraphInput
        field={GistConstants.MODAL_FIELD_CONTENT}
        required
        maxLength={GistConstants.MAX_CONTENT_CHARS}
        placeholder="Paste or write your gist content..."
      />
    </Label>
  </Modal>
);

export interface GistUpdateModalProps {
  readonly originMsgId: string;
  readonly baseHash: string;
  readonly title: string;
  readonly content: string;
  readonly defaultMessage: string;
  readonly isEditAgain?: boolean;
}

export const GistUpdateModal = ({
  originMsgId,
  baseHash,
  title,
  content,
  defaultMessage,
  isEditAgain = false,
}: GistUpdateModalProps): UiNode => (
  <Modal
    customId={
      isEditAgain
        ? ActionLinks.gist.editAgainModal(originMsgId, decodeCommitHash(baseHash))
        : ActionLinks.gist.updateModal(originMsgId, decodeCommitHash(baseHash))
    }
    title={`Update ${title}`.slice(0, 45)}
  >
    <Label label="Content">
      <ParagraphInput
        field={GistConstants.MODAL_FIELD_CONTENT}
        required
        maxLength={GistConstants.MAX_CONTENT_CHARS}
        value={content}
      />
    </Label>
    <Label label="Commit Message">
      <ShortInput
        field={GistConstants.MODAL_FIELD_MESSAGE}
        required={false}
        maxLength={GistConstants.MAX_COMMIT_MSG_CHARS}
        value={defaultMessage}
        placeholder="Describe your change"
      />
    </Label>
  </Modal>
);

export interface GistSettingsModalProps {
  readonly originMsgId: string;
  readonly head: HeadModal;
  readonly surface: GistSurface;
}

export const GistSettingsModal = ({
  originMsgId,
  head,
  surface,
}: GistSettingsModalProps): UiNode => (
  <Modal customId={ActionLinks.gist.settingModal(originMsgId)} title="Gist Settings">
    <Label label="Title">
      <ShortInput
        field={GistConstants.MODAL_FIELD_TITLE}
        required
        maxLength={GistConstants.MAX_TITLE_CHARS}
        value={head.title}
      />
    </Label>
    <AllowedEditorsField
      surface={surface}
      defaultEditors={head.allowedEditors}
      guildDescription="Users or roles permitted to edit this gist"
    />
    <Label label="Extension">
      <ShortInput
        field={GistConstants.MODAL_FIELD_EXT}
        required={false}
        maxLength={GistConstants.MAX_EXT_CHARS}
        value={head.ext}
      />
    </Label>
    <DeadlineSelectField placeholder="Keep current deadline" />
    <Label
      label="Gist Policy"
      description={
        head.spoiler
          ? "Spoiler is locked on and cannot be changed"
          : "Toggle whether this gist accepts edits"
      }
    >
      <CheckboxGroup
        field={GistConstants.MODAL_FIELD_POLICY}
        required={false}
        minValues={0}
        maxValues={1}
      >
        <CheckboxGroupOption
          label="Editable"
          value={GistConstants.POLICY_EDITABLE}
          description="Allow updates and commits to this gist"
          default={head.editable}
        />
      </CheckboxGroup>
    </Label>
  </Modal>
);
