import { Action, Command, CommandGroup } from "conducord";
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
import botRoute22 from "./routes/bot/commands/convert/expression";
import botRoute23 from "./routes/bot/commands/convert/help";
import botRoute24 from "./routes/bot/commands/convert/index";
import botRoute25 from "./routes/bot/commands/convert/unit";
import botRoute26 from "./routes/bot/commands/gist/fork";
import botRoute27 from "./routes/bot/commands/gist/help";
import botRoute28 from "./routes/bot/commands/gist/new";
import botGroupMeta0 from "./routes/bot/commands/convert/_group";
import botGroupMeta1 from "./routes/bot/commands/gist/_group";

export const botRoutes = [
  Action.bindPath(botRoute0, "actions/gist/commit-button"),
  Action.bindPath(botRoute1, "actions/gist/diff-button"),
  Action.bindPath(botRoute2, "actions/gist/edit-again-button"),
  Action.bindPath(botRoute3, "actions/gist/edit-again-modal"),
  Action.bindPath(botRoute4, "actions/gist/init-commit-button"),
  Action.bindPath(botRoute5, "actions/gist/init-diff-button"),
  Action.bindPath(botRoute6, "actions/gist/init-edit-button"),
  Action.bindPath(botRoute7, "actions/gist/init-edit-modal"),
  Action.bindPath(botRoute8, "actions/gist/init-setting-button"),
  Action.bindPath(botRoute9, "actions/gist/init-setting-modal"),
  Action.bindPath(botRoute10, "actions/gist/log-action"),
  Action.bindPath(botRoute11, "actions/gist/log-open"),
  Action.bindPath(botRoute12, "actions/gist/log-page"),
  Action.bindPath(botRoute13, "actions/gist/log-select"),
  Action.bindPath(botRoute14, "actions/gist/new-modal"),
  Action.bindPath(botRoute15, "actions/gist/repost-button"),
  Action.bindPath(botRoute16, "actions/gist/reveal-button"),
  Action.bindPath(botRoute17, "actions/gist/setting-button"),
  Action.bindPath(botRoute18, "actions/gist/setting-modal"),
  Action.bindPath(botRoute19, "actions/gist/tool-select"),
  Action.bindPath(botRoute20, "actions/gist/update-button"),
  Action.bindPath(botRoute21, "actions/gist/update-modal"),
  CommandGroup.fromMeta({
    name: "convert",
    meta: botGroupMeta0,
    subcommands: [
      Command.bindName(botRoute22, "expression"),
      Command.bindName(botRoute23, "help"),
      Command.bindName(botRoute24, "index"),
      Command.bindName(botRoute25, "unit"),
    ],
  }),
  CommandGroup.fromMeta({
    name: "gist",
    meta: botGroupMeta1,
    subcommands: [
      Command.bindName(botRoute26, "fork"),
      Command.bindName(botRoute27, "help"),
      Command.bindName(botRoute28, "new"),
    ],
  }),
] as const;
