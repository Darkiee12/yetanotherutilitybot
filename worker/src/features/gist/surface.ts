import { Array as Arr, Data, Effect, Match, Option } from "effect";
import type { GuildMember } from "effecord/model/guild";
import {
  type ContextualInteraction,
  InteractionContextType,
  interactionContext,
  interactionOwners,
} from "effecord/model/interaction";
import type { PermissionFlag, PermissionFlags } from "effecord/model/permission";
import type { User } from "effecord/model/user";
import { GistConstants } from "./constants";
import {
  AuthorizedAdmin,
  AuthorizedEditor,
  DeadlineExpiredError,
  PermissionDeniedError,
  type Principal,
} from "./domain";

export class SurfaceResolutionError extends Data.TaggedError("SurfaceResolutionError")<{
  readonly reason: string;
}> {}

export type DirectMessageContext =
  | typeof InteractionContextType.enums.BotDm
  | typeof InteractionContextType.enums.PrivateChannel;

export type GistSurface = Data.TaggedEnum<{
  readonly Guild: {
    readonly user: User;
    readonly member: Option.Option<GuildMember>;
    readonly hasGuildAuth: boolean;
    readonly memberRoleIds: ReadonlyArray<string>;
    readonly isModerator: boolean;
    readonly canUseExternalApps: boolean;
  };
  readonly DirectMessage: {
    readonly user: User;
    readonly context: DirectMessageContext;
  };
}>;

const SurfaceEnum = Data.taggedEnum<GistSurface>();

const hasPermission = (permsOpt: Option.Option<PermissionFlags>, flag: PermissionFlag): boolean =>
  Option.exists(permsOpt, (perms) => perms.has("Administrator") || perms.has(flag));

const inferContext = (interaction: ContextualInteraction): InteractionContextType =>
  Option.getOrElse(interactionContext(interaction), () =>
    Option.isSome(Option.fromUndefinedOr(interaction.guildId)) ||
    Option.isSome(Option.fromUndefinedOr(interaction.member))
      ? InteractionContextType.enums.Guild
      : InteractionContextType.enums.BotDm,
  );

const resolve = (
  interaction: ContextualInteraction,
): Effect.Effect<GistSurface, SurfaceResolutionError> => {
  const ctx = inferContext(interaction);

  if (ctx === InteractionContextType.enums.Guild) {
    const memberOpt = Option.fromUndefinedOr(interaction.member);

    const userOpt = Option.flatMap(memberOpt, (member) => Option.fromUndefinedOr(member.user)).pipe(
      Option.orElse(() => Option.fromUndefinedOr(interaction.user)),
    );

    return Option.match(userOpt, {
      onNone: () =>
        Effect.fail(new SurfaceResolutionError({ reason: "Missing guild interaction user" })),
      onSome: (user) => {
        const owners = interactionOwners(interaction);
        const hasGuildAuth = Option.isSome(owners.guildInstall);
        const memberPerms = Option.flatMap(memberOpt, (m) => Option.fromUndefinedOr(m.permissions));

        const memberRoleIds = Option.match(memberOpt, {
          onNone: () => [],
          onSome: (m) => Arr.map(m.roles, (roleId) => String(roleId)),
        });

        const isModerator = hasPermission(memberPerms, "ManageMessages");

        const canUseExternalApps = Option.match(memberPerms, {
          onNone: () => hasGuildAuth,
          onSome: (perms) => perms.has("Administrator") || perms.has("UseExternalApps"),
        });

        return Effect.succeed(
          SurfaceEnum.Guild({
            user,
            member: memberOpt,
            hasGuildAuth,
            memberRoleIds,
            isModerator,
            canUseExternalApps,
          }),
        );
      },
    });
  }

  return Option.match(Option.fromUndefinedOr(interaction.user), {
    onNone: () =>
      Effect.fail(new SurfaceResolutionError({ reason: "Missing DM interaction user" })),
    onSome: (user) =>
      Effect.succeed(
        SurfaceEnum.DirectMessage({
          user,
          context: ctx,
        }),
      ),
  });
};

const userId = (surface: GistSurface): string => String(surface.user.id);

const username = (surface: GistSurface): string => surface.user.username;

const memberRoleIds = (surface: GistSurface): ReadonlyArray<string> =>
  SurfaceEnum.$match(surface, {
    Guild: (guild) => guild.memberRoleIds,
    DirectMessage: () => [],
  });

const isModerator = (surface: GistSurface): boolean =>
  SurfaceEnum.$match(surface, {
    Guild: (guild) => guild.isModerator,
    DirectMessage: () => false,
  });

const assertCanCreatePublic = (surface: GistSurface): Effect.Effect<void, PermissionDeniedError> =>
  SurfaceEnum.$match(surface, {
    DirectMessage: () => Effect.void,
    Guild: (guild) =>
      !guild.hasGuildAuth && !guild.canUseExternalApps
        ? Effect.fail(
            new PermissionDeniedError({
              reason:
                "You need the Use External Apps permission in this server to create public gists via User Install. Ask a server admin to grant USE_EXTERNAL_APPS or install the bot in this server.",
            }),
          )
        : Effect.void,
  });

const canEdit = (
  surface: GistSurface,
  params: {
    readonly createdById: string;
    readonly allowedEditors: ReadonlyArray<Principal>;
    readonly deadline: Option.Option<number>;
    readonly nowUnixSec: number;
  },
): Effect.Effect<AuthorizedEditor, PermissionDeniedError | DeadlineExpiredError> => {
  const actorId = userId(surface);
  const actorIsAdmin = actorId === params.createdById || isModerator(surface);

  if (
    Option.isSome(params.deadline) &&
    params.nowUnixSec > params.deadline.value &&
    !actorIsAdmin
  ) {
    return Effect.fail(new DeadlineExpiredError({ deadline: params.deadline.value }));
  }

  if (params.allowedEditors.length === 0 || actorIsAdmin) {
    return Effect.succeed(
      new AuthorizedEditor({
        userId: actorId,
        username: username(surface),
      }),
    );
  }

  const roles = memberRoleIds(surface);

  const permitted = Arr.some(params.allowedEditors, (entry) =>
    Match.value(entry.kind).pipe(
      Match.when("user", () => entry.id === actorId),
      Match.when("role", () => Arr.contains(roles, entry.id)),
      Match.exhaustive,
    ),
  );

  if (!permitted) {
    return Effect.fail(
      new PermissionDeniedError({
        reason: "You are not listed as an allowed editor for this gist.",
      }),
    );
  }

  return Effect.succeed(
    new AuthorizedEditor({
      userId: actorId,
      username: username(surface),
    }),
  );
};

const canManageSettings = (
  surface: GistSurface,
  createdById: string,
): Effect.Effect<AuthorizedAdmin, PermissionDeniedError> => {
  const actorId = userId(surface);

  return SurfaceEnum.$match(surface, {
    Guild: (guild) =>
      actorId === createdById || guild.isModerator
        ? Effect.succeed(new AuthorizedAdmin({ userId: actorId, username: guild.user.username }))
        : Effect.fail(
            new PermissionDeniedError({
              reason:
                "Only the gist creator or a moderator with Manage Messages can change settings.",
            }),
          ),
    DirectMessage: (dm) =>
      actorId === createdById
        ? Effect.succeed(new AuthorizedAdmin({ userId: actorId, username: dm.user.username }))
        : Effect.fail(
            new PermissionDeniedError({
              reason: "Only the gist creator can change settings in Direct Messages.",
            }),
          ),
  });
};

const resolveDmEditors = (
  choiceOpt: Option.Option<string>,
  creatorId: string,
): ReadonlyArray<Principal> =>
  Option.match(choiceOpt, {
    onNone: () => [],
    onSome: (choice) =>
      choice === GistConstants.DM_EDITORS_ONLY_ME ? [{ kind: "user", id: creatorId }] : [],
  });

export const GistSurface = {
  Guild: SurfaceEnum.Guild,
  DirectMessage: SurfaceEnum.DirectMessage,
  $match: SurfaceEnum.$match,
  $is: SurfaceEnum.$is,
  resolve,
  userId,
  username,
  memberRoleIds,
  isModerator,
  assertCanCreatePublic,
  canEdit,
  canManageSettings,
  resolveDmEditors,
} as const;
