import { Command, CommandGroup } from "conducord";
import botRoute0 from "./routes/bot/actions/gist/commit-button";
import botRoute1 from "./routes/bot/actions/gist/diff-button";
import botRoute2 from "./routes/bot/actions/gist/edit-again-button";
import botRoute3 from "./routes/bot/actions/gist/edit-again-modal";
import botRoute4 from "./routes/bot/actions/gist/init-commit-button";
import botRoute5 from "./routes/bot/actions/gist/init-diff-button";
import botRoute6 from "./routes/bot/actions/gist/init-edit-button";
import botRoute7 from "./routes/bot/actions/gist/init-edit-modal";
import botRoute8 from "./routes/bot/actions/gist/init-setting-button";
import botRoute9 from "./routes/bot/actions/gist/init-setting-modal";
import botRoute10 from "./routes/bot/actions/gist/log-action";
import botRoute11 from "./routes/bot/actions/gist/log-open";
import botRoute12 from "./routes/bot/actions/gist/log-page";
import botRoute13 from "./routes/bot/actions/gist/log-select";
import botRoute14 from "./routes/bot/actions/gist/new-modal";
import botRoute15 from "./routes/bot/actions/gist/repost-button";
import botRoute16 from "./routes/bot/actions/gist/reveal-button";
import botRoute17 from "./routes/bot/actions/gist/setting-button";
import botRoute18 from "./routes/bot/actions/gist/setting-modal";
import botRoute19 from "./routes/bot/actions/gist/tool-select";
import botRoute20 from "./routes/bot/actions/gist/update-button";
import botRoute21 from "./routes/bot/actions/gist/update-modal";
import botRoute22 from "./routes/bot/commands/convert/help";
import botRoute23 from "./routes/bot/commands/convert/index";
import botRoute24 from "./routes/bot/commands/gist/fork";
import botRoute25 from "./routes/bot/commands/gist/help";
import botRoute26 from "./routes/bot/commands/gist/new";
import botGroupMeta0 from "./routes/bot/commands/convert/_group";
import botGroupMeta1 from "./routes/bot/commands/gist/_group";

export const botRoutes = [
  botRoute0,
  botRoute1,
  botRoute2,
  botRoute3,
  botRoute4,
  botRoute5,
  botRoute6,
  botRoute7,
  botRoute8,
  botRoute9,
  botRoute10,
  botRoute11,
  botRoute12,
  botRoute13,
  botRoute14,
  botRoute15,
  botRoute16,
  botRoute17,
  botRoute18,
  botRoute19,
  botRoute20,
  botRoute21,
  CommandGroup.fromMeta({
    name: "convert",
    meta: botGroupMeta0,
    subcommands: [
      Command.bindName(botRoute22, "help"),
      Command.bindName(botRoute23, "index"),
    ],
  }),
  CommandGroup.fromMeta({
    name: "gist",
    meta: botGroupMeta1,
    subcommands: [
      Command.bindName(botRoute24, "fork"),
      Command.bindName(botRoute25, "help"),
      Command.bindName(botRoute26, "new"),
    ],
  }),
] as const;
