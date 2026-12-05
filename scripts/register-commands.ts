import { Effect, Option, Schema } from "effect";
import { CreateApplicationCommandBody } from "effecord/rest";
import { botRegistry } from "../worker/src/index";
import { DiscordConstants } from "../worker/src/shared/constants";

const encodeCommandsJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(CreateApplicationCommandBody)),
);

const readEnv = (key: string): Option.Option<string> =>
  Option.fromUndefinedOr(process.env[key]).pipe(Option.filter((v) => v.length > 0));

const program = Effect.gen(function* () {
  const appIdOpt = readEnv("DISCORD_APPLICATION_ID");
  const botTokenOpt = readEnv("DISCORD_BOT_TOKEN");
  const guildIdOpt = readEnv("DISCORD_GUILD_ID");
  const apiBase = Option.getOrElse(
    readEnv("DISCORD_API_BASE"),
    () => DiscordConstants.API_BASE_DEFAULT,
  );

  const creds = Option.all({ appId: appIdOpt, botToken: botTokenOpt });
  if (Option.isNone(creds)) {
    throw new Error("DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN are required.");
  }

  const endpoint = Option.match(guildIdOpt, {
    onNone: () => `${apiBase}/applications/${creds.value.appId}/commands`,
    onSome: (guildId) =>
      `${apiBase}/applications/${creds.value.appId}/guilds/${guildId}/commands`,
  });

  const payload = yield* encodeCommandsJson(botRegistry.allCommandDefinitions);
  const response = yield* Effect.tryPromise({
    try: () =>
      fetch(endpoint, {
        method: "PUT",
        headers: {
          authorization: `Bot ${creds.value.botToken}`,
          "content-type": DiscordConstants.CONTENT_TYPE_JSON,
        },
        body: payload,
      }),
    catch: (err) => new Error(`Command registration request failed: ${String(err)}`),
  });

  const body = yield* Effect.tryPromise({
    try: () => response.text(),
    catch: (err) => new Error(`Failed reading Discord response: ${String(err)}`),
  });

  if (!response.ok) {
    throw new Error(`Discord API ${response.status}: ${body}`);
  }

  console.log(
    `Registered ${botRegistry.allCommandDefinitions.length} command(s) to ${endpoint}.`,
  );
});

Effect.runPromise(program).catch((err) => {
  console.error(err);
  process.exit(1);
});
