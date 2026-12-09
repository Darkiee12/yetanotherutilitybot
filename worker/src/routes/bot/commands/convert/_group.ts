import { CommandGroup } from "conducord";
import { ApplicationIntegrationType } from "effecord/model/application";
import { InteractionContextType } from "effecord/model/interaction";

export default CommandGroup.meta({
  description: "Convert units, currencies, number bases (2-36), timezones, and colors",
  integrationTypes: [
    ApplicationIntegrationType.enums.GuildInstall,
    ApplicationIntegrationType.enums.UserInstall,
  ],
  contexts: [
    InteractionContextType.enums.Guild,
    InteractionContextType.enums.BotDm,
    InteractionContextType.enums.PrivateChannel,
  ],
});
