import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type GuildMember } from "discord.js";
import type { ChatBridge } from "../bridge/chat.js";
import { isStaff } from "../permissions.js";

export const data = new SlashCommandBuilder()
  .setName("mcsay")
  .setDescription("Send a message to the Minecraft server chat (staff only)")
  .addStringOption((option) =>
    option.setName("message").setDescription("Message to broadcast in-game").setRequired(true).setMaxLength(256),
  );

export async function execute(interaction: ChatInputCommandInteraction, bridge: ChatBridge): Promise<void> {
  const payload = (content: string) => ({ content, flags: MessageFlags.Ephemeral }) as const;

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.reply(payload("Μόνο staff μπορεί να χρησιμοποιήσει το `/mcsay`."));
    return;
  }

  if (!bridge.enabled) {
    await interaction.reply(payload("Το chat bridge δεν είναι ενεργό (λείπουν `BRIDGE_SECRET` / `MC_CHAT_CHANNEL_ID`)."));
    return;
  }

  bridge.enqueue(interaction.user.username, interaction.options.getString("message", true));
  await interaction.reply(payload("Στάλθηκε στο Minecraft chat."));
}
