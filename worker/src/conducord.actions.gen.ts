import { Action, type ActionLinkFn } from "conducord";
import type botRoute0 from "./routes/bot/actions/gist/commit-button";
import type botRoute1 from "./routes/bot/actions/gist/diff-button";
import type botRoute2 from "./routes/bot/actions/gist/edit-again-button";
import type botRoute3 from "./routes/bot/actions/gist/edit-again-modal";
import type botRoute4 from "./routes/bot/actions/gist/init-commit-button";
import type botRoute5 from "./routes/bot/actions/gist/init-diff-button";
import type botRoute6 from "./routes/bot/actions/gist/init-edit-button";
import type botRoute7 from "./routes/bot/actions/gist/init-edit-modal";
import type botRoute8 from "./routes/bot/actions/gist/init-setting-button";
import type botRoute9 from "./routes/bot/actions/gist/init-setting-modal";
import type botRoute10 from "./routes/bot/actions/gist/log-action";
import type botRoute11 from "./routes/bot/actions/gist/log-open";
import type botRoute12 from "./routes/bot/actions/gist/log-page";
import type botRoute13 from "./routes/bot/actions/gist/log-select";
import type botRoute14 from "./routes/bot/actions/gist/new-modal";
import type botRoute15 from "./routes/bot/actions/gist/repost-button";
import type botRoute16 from "./routes/bot/actions/gist/reveal-button";
import type botRoute17 from "./routes/bot/actions/gist/setting-button";
import type botRoute18 from "./routes/bot/actions/gist/setting-modal";
import type botRoute19 from "./routes/bot/actions/gist/tool-select";
import type botRoute20 from "./routes/bot/actions/gist/update-button";
import type botRoute21 from "./routes/bot/actions/gist/update-modal";

export interface ActionLinks {
  readonly gist: {
    readonly commitButton: ActionLinkFn<typeof botRoute0>;
    readonly diffButton: ActionLinkFn<typeof botRoute1>;
    readonly editAgainButton: ActionLinkFn<typeof botRoute2>;
    readonly editAgainModal: ActionLinkFn<typeof botRoute3>;
    readonly initCommitButton: ActionLinkFn<typeof botRoute4>;
    readonly initDiffButton: ActionLinkFn<typeof botRoute5>;
    readonly initEditButton: ActionLinkFn<typeof botRoute6>;
    readonly initEditModal: ActionLinkFn<typeof botRoute7>;
    readonly initSettingButton: ActionLinkFn<typeof botRoute8>;
    readonly initSettingModal: ActionLinkFn<typeof botRoute9>;
    readonly logAction: ActionLinkFn<typeof botRoute10>;
    readonly logOpen: ActionLinkFn<typeof botRoute11>;
    readonly logPage: ActionLinkFn<typeof botRoute12>;
    readonly logSelect: ActionLinkFn<typeof botRoute13>;
    readonly newModal: ActionLinkFn<typeof botRoute14>;
    readonly repostButton: ActionLinkFn<typeof botRoute15>;
    readonly revealButton: ActionLinkFn<typeof botRoute16>;
    readonly settingButton: ActionLinkFn<typeof botRoute17>;
    readonly settingModal: ActionLinkFn<typeof botRoute18>;
    readonly toolSelect: ActionLinkFn<typeof botRoute19>;
    readonly updateButton: ActionLinkFn<typeof botRoute20>;
    readonly updateModal: ActionLinkFn<typeof botRoute21>;
  };
}

export const ActionLinks: ActionLinks = {
  gist: {
    commitButton: Action.link<typeof botRoute0>("actions/gist/commit-button", "7vQtAb"),
    diffButton: Action.link<typeof botRoute1>("actions/gist/diff-button", "zqFz1c"),
    editAgainButton: Action.link<typeof botRoute2>("actions/gist/edit-again-button", "dffqmZ"),
    editAgainModal: Action.link<typeof botRoute3>("actions/gist/edit-again-modal", "TtzPtJ"),
    initCommitButton: Action.link<typeof botRoute4>("actions/gist/init-commit-button", "D2Pnht"),
    initDiffButton: Action.link<typeof botRoute5>("actions/gist/init-diff-button", "UhRpEf"),
    initEditButton: Action.link<typeof botRoute6>("actions/gist/init-edit-button", "662I59"),
    initEditModal: Action.link<typeof botRoute7>("actions/gist/init-edit-modal", "89RrTN"),
    initSettingButton: Action.link<typeof botRoute8>("actions/gist/init-setting-button", "DfGiv8"),
    initSettingModal: Action.link<typeof botRoute9>("actions/gist/init-setting-modal", "6caHOi"),
    logAction: Action.link<typeof botRoute10>("actions/gist/log-action", "ChCfeN"),
    logOpen: Action.link<typeof botRoute11>("actions/gist/log-open", "LfIsby"),
    logPage: Action.link<typeof botRoute12>("actions/gist/log-page", "maIikd"),
    logSelect: Action.link<typeof botRoute13>("actions/gist/log-select", "3FZSJ5"),
    newModal: Action.link<typeof botRoute14>("actions/gist/new-modal", "iYiS6O"),
    repostButton: Action.link<typeof botRoute15>("actions/gist/repost-button", "d7c0fo"),
    revealButton: Action.link<typeof botRoute16>("actions/gist/reveal-button", "55ZR6J"),
    settingButton: Action.link<typeof botRoute17>("actions/gist/setting-button", "ZS88iU"),
    settingModal: Action.link<typeof botRoute18>("actions/gist/setting-modal", "CaKNn1"),
    toolSelect: Action.link<typeof botRoute19>("actions/gist/tool-select", "swYVtC"),
    updateButton: Action.link<typeof botRoute20>("actions/gist/update-button", "2dUZEq"),
    updateModal: Action.link<typeof botRoute21>("actions/gist/update-modal", "Q6RWqG"),
  },
};
