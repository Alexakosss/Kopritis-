import { EmbedBuilder, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { config } from "../config.js";

const FLAVORS = [
  { text: "Πάλι το ξέχασες ρε μλκ;", color: 0xff5d5d },
  { text: "Άντε πούλο — και μετά μπες.", color: 0xff5d5d },
  { text: "Πάρ' το και μη ρωτήσεις ξανά.", color: 0x3ddc84 },
  { text: "Ορίστε, κύριε.", color: 0x3ddc84 },
  { text: "Το IP είναι δωρεάν, η μνήμη σου όχι.", color: 0xffcc4d },
];

export const data = new SlashCommandBuilder()
  .setName("getip")
  .setDescription("Σου δείχνει το IP του Minecraft server");

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const flavor = FLAVORS[Math.floor(Math.random() * FLAVORS.length)];
  const address = `${config.minecraft.host}:${config.minecraft.port}`;

  const embed = new EmbedBuilder()
    .setColor(flavor.color)
    .setTitle(config.panel.title)
    .setDescription(`${flavor.text}\n\n\`\`\`\n${address}\n\`\`\``)
    .setFooter({ text: "Java Edition · πάτα πάνω στο IP για αντιγραφή" });

  await interaction.reply({ embeds: [embed] });
}
