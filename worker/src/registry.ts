import type { Effect, Option } from "effect";
import { Array as Arr, Data, Option as Opt } from "effect";
import type { ApplicationIntegrationType } from "effecord/model/application";
import type { Interaction, InteractionContextType } from "effecord/model/interaction";
import type { CreateApplicationCommandBody, CreateInteractionResponseBody } from "effecord/rest";
import type { WorkerEnv } from "./env";
import type { UploadFile } from "./shared/discord";

export interface FeatureDispatchContext {
  readonly env: WorkerEnv;
  readonly interaction: Interaction;
  readonly fetcher?: typeof fetch;
}

export interface CommandScope {
  readonly integrationTypes: ReadonlyArray<ApplicationIntegrationType>;
  readonly contexts: ReadonlyArray<InteractionContextType>;
}

export type FeatureResponse = Data.TaggedEnum<{
  readonly Json: {
    readonly body: CreateInteractionResponseBody;
  };
  readonly Multipart: {
    readonly body: CreateInteractionResponseBody;
    readonly files: ReadonlyArray<UploadFile>;
  };
  readonly Deferred: {
    readonly ack: CreateInteractionResponseBody;
    readonly followup: Effect.Effect<void, Error>;
  };
}>;

export const FeatureResponse = Data.taggedEnum<FeatureResponse>();

export interface FeatureModule {
  readonly name: string;
  readonly customIdPrefix: string;
  readonly scope: CommandScope;
  readonly commands: ReadonlyArray<CreateApplicationCommandBody>;
  readonly handle: (ctx: FeatureDispatchContext) => Effect.Effect<FeatureResponse, Error>;
}

const applyScopeToCommand = (
  command: CreateApplicationCommandBody,
  scope: CommandScope,
): CreateApplicationCommandBody => ({
  ...command,
  integrationTypes: Opt.getOrElse(
    Opt.fromUndefinedOr(command.integrationTypes),
    () => scope.integrationTypes,
  ),
  contexts: Opt.getOrElse(Opt.fromUndefinedOr(command.contexts), () => scope.contexts),
});

const makeRegistry = (modules: ReadonlyArray<FeatureModule>) => {
  const allCommandDefinitions: ReadonlyArray<CreateApplicationCommandBody> = Arr.flatMap(
    modules,
    (mod) => Arr.map(mod.commands, (cmd) => applyScopeToCommand(cmd, mod.scope)),
  );

  const findByCommand = (commandName: string): Option.Option<FeatureModule> =>
    Arr.findFirst(modules, (mod) => Arr.some(mod.commands, (cmd) => cmd.name === commandName));

  const findByCustomId = (customId: string): Option.Option<FeatureModule> =>
    Arr.findFirst(modules, (mod) => customId.startsWith(mod.customIdPrefix));

  return {
    modules,
    allCommandDefinitions,
    findByCommand,
    findByCustomId,
  } as const;
};

export const FeatureRegistry = {
  make: makeRegistry,
} as const;

export type FeatureRegistryInstance = ReturnType<typeof makeRegistry>;
