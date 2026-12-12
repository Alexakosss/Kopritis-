package com.koprites.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import io.papermc.paper.event.player.AsyncChatEvent;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Bukkit;
import org.bukkit.Location;
import org.bukkit.World;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

public final class KopritesBridge extends JavaPlugin implements Listener {
    private static final String[] STAT_KEYS = {
        "minecraft:player_kills",
        "minecraft:damage_dealt",
        "minecraft:damage_taken",
        "minecraft:deaths",
        "minecraft:mob_kills",
        "minecraft:mine_block",
    };
    private static final String[] STAT_IDS = {
        "player_kills",
        "damage_dealt",
        "damage_taken",
        "deaths",
        "mob_kills",
        "mine_block",
    };

    private final AtomicBoolean polling = new AtomicBoolean();
    private HttpClient http;
    private String botUrl;
    private String secret;
    private volatile long lastErrorLog;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        botUrl = getConfig().getString("bot-url", "https://kopritis.onrender.com").replaceAll("/+$", "");
        secret = getConfig().getString("secret", "");
        int pollSeconds = Math.max(1, getConfig().getInt("poll-seconds", 2));

        if (secret.isBlank() || "change-me".equals(secret)) {
            getLogger().warning(
                "Set a real 'secret' in plugins/KopritesBridge/config.yml (it must match BRIDGE_SECRET on the bot).");
        }

        http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        Bukkit.getPluginManager().registerEvents(this, this);
        Bukkit.getScheduler().runTaskTimerAsynchronously(this, this::poll, 40L, pollSeconds * 20L);
        Bukkit.getScheduler().runTaskTimerAsynchronously(this, this::pollCommands, 60L, 40L);
        Bukkit.getScheduler().runTaskTimerAsynchronously(this, this::reportStats, 100L, 20L * 120L);
        getLogger().info("KopritesBridge enabled -> " + botUrl + " (poll every " + pollSeconds + "s)");
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onChat(AsyncChatEvent event) {
        String message = PlainTextComponentSerializer.plainText().serialize(event.message()).trim();
        if (message.isEmpty()) {
            return;
        }

        post("/mc/chat", "name=" + encode(event.getPlayer().getName()) + "&message=" + encode(message));
    }

    @EventHandler(priority = EventPriority.MONITOR)
    public void onJoin(PlayerJoinEvent event) {
        String ip = "unknown";
        var address = event.getPlayer().getAddress();
        if (address != null && address.getAddress() != null) {
            ip = address.getAddress().getHostAddress();
        }

        post("/mc/join", "name=" + encode(event.getPlayer().getName()) + "&ip=" + encode(ip));
    }

    private void post(String path, String body) {
        HttpRequest request = HttpRequest.newBuilder(URI.create(botUrl + path))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .header("x-bridge-secret", secret)
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();

        http.sendAsync(request, HttpResponse.BodyHandlers.discarding())
                .thenAccept(response -> {
                    if (response.statusCode() != 200) {
                        warnThrottled("Bridge POST " + path + " returned HTTP " + response.statusCode());
                    }
                })
                .exceptionally(error -> {
                    warnThrottled("Bridge POST " + path + " failed: " + rootMessage(error));
                    return null;
                });
    }

    private void poll() {
        if (!polling.compareAndSet(false, true)) {
            return;
        }

        HttpRequest request = HttpRequest.newBuilder(URI.create(botUrl + "/mc/outbox"))
                .timeout(Duration.ofSeconds(15))
                .header("x-bridge-secret", secret)
                .GET()
                .build();

        http.sendAsync(request, HttpResponse.BodyHandlers.ofString())
                .thenAccept(response -> {
                    polling.set(false);
                    if (response.statusCode() != 200 || response.body().isEmpty()) {
                        return;
                    }
                    Bukkit.getScheduler().runTask(this, () -> broadcastAll(response.body()));
                })
                .exceptionally(error -> {
                    polling.set(false);
                    warnThrottled("Outbox poll failed: " + rootMessage(error));
                    return null;
                });
    }

    private void broadcastAll(String body) {
        for (String line : body.split("\n")) {
            if (line.isBlank()) {
                continue;
            }
            int tab = line.indexOf('\t');
            String author = tab >= 0 ? line.substring(0, tab) : "Discord";
            String text = tab >= 0 ? line.substring(tab + 1) : line;
            Component component = Component.text("[Discord] ", NamedTextColor.DARK_AQUA)
                    .append(Component.text(author, NamedTextColor.AQUA))
                    .append(Component.text(": ", NamedTextColor.GRAY))
                    .append(Component.text(text, NamedTextColor.WHITE));
            Bukkit.getServer().broadcast(component);
        }
    }

    private void pollCommands() {
        HttpRequest request = HttpRequest.newBuilder(URI.create(botUrl + "/mc/commands"))
                .timeout(Duration.ofSeconds(15))
                .header("x-bridge-secret", secret)
                .GET()
                .build();

        http.sendAsync(request, HttpResponse.BodyHandlers.ofString())
                .thenAccept(response -> {
                    if (response.statusCode() != 200 || response.body().isBlank()) {
                        return;
                    }
                    for (String line : response.body().split("\n")) {
                        String command = line.trim();
                        if (!command.isEmpty()) {
                            Bukkit.getScheduler().runTask(this, () -> handleCommand(command));
                        }
                    }
                })
                .exceptionally(error -> {
                    warnThrottled("Command poll failed: " + rootMessage(error));
                    return null;
                });
    }

    private void handleCommand(String command) {
        if (command.startsWith("coords ")) {
            reportCoords(command.substring("coords ".length()).trim());
        }
    }

    private void reportCoords(String requestId) {
        if (requestId.isEmpty()) {
            return;
        }

        JsonArray players = new JsonArray();
        for (Player player : Bukkit.getOnlinePlayers()) {
            Location location = player.getLocation();
            JsonObject entry = new JsonObject();
            entry.addProperty("name", player.getName());
            entry.addProperty("environment", location.getWorld().getEnvironment().name());
            entry.addProperty("x", location.getX());
            entry.addProperty("y", location.getY());
            entry.addProperty("z", location.getZ());
            players.add(entry);
        }

        JsonObject payload = new JsonObject();
        payload.addProperty("requestId", requestId);
        payload.add("players", players);
        postJson("/mc/coords", payload.toString());
    }

    private void reportStats() {
        try {
            Path container = Bukkit.getWorldContainer().toPath();
            Map<String, String> names = loadNames(container.resolve("usercache.json"));

            Map<String, String> bestName = new LinkedHashMap<>();
            Map<String, Long> bestValue = new LinkedHashMap<>();
            int scanned = 0;
            for (World world : Bukkit.getWorlds()) {
                Path statsDir = world.getWorldFolder().toPath().resolve("stats");
                scanned += scanStats(statsDir, names, bestName, bestValue);
            }

            JsonArray categories = new JsonArray();
            for (int i = 0; i < STAT_IDS.length; i++) {
                String name = bestName.get(STAT_IDS[i]);
                if (name == null) {
                    continue;
                }
                JsonObject category = new JsonObject();
                category.addProperty("key", STAT_IDS[i]);
                category.addProperty("name", name);
                category.addProperty("value", bestValue.get(STAT_IDS[i]));
                categories.add(category);
            }

            JsonObject payload = new JsonObject();
            payload.add("categories", categories);
            postJson("/mc/stats", payload.toString());
            if (scanned == 0) {
                getLogger().info("No player stats files found yet; posted empty stats.");
            }
        } catch (Exception error) {
            warnThrottled("Stats report failed: " + rootMessage(error));
        }
    }

    private Map<String, String> loadNames(Path cache) throws IOException {
        Map<String, String> names = new HashMap<>();
        if (!Files.exists(cache)) {
            return names;
        }
        JsonArray entries = JsonParser.parseString(Files.readString(cache)).getAsJsonArray();
        for (JsonElement element : entries) {
            JsonObject entry = element.getAsJsonObject();
            String uuid = entry.get("uuid").getAsString().replace("-", "");
            String name = entry.get("name").getAsString();
            names.put(uuid, name);
        }
        return names;
    }

    private int scanStats(
            Path statsDir,
            Map<String, String> names,
            Map<String, String> bestName,
            Map<String, Long> bestValue) throws IOException {
        if (!Files.isDirectory(statsDir)) {
            return 0;
        }

        int scanned = 0;
        try (DirectoryStream<Path> files = Files.newDirectoryStream(statsDir, "*.json")) {
            for (Path file : files) {
                String uuid = file.getFileName().toString().replace(".json", "").replace("-", "");
                String name = names.get(uuid);
                if (name == null) {
                    continue;
                }
                JsonObject stats;
                try {
                    JsonElement root = JsonParser.parseString(Files.readString(file));
                    if (!root.isJsonObject() || !root.getAsJsonObject().has("stats")) {
                        continue;
                    }
                    stats = root.getAsJsonObject().getAsJsonObject("stats");
                } catch (Exception ignored) {
                    continue;
                }
                scanned++;
                for (int i = 0; i < STAT_KEYS.length; i++) {
                    JsonElement value = stats.get(STAT_KEYS[i]);
                    if (value == null || !value.isJsonPrimitive()) {
                        continue;
                    }
                    long number;
                    try {
                        number = value.getAsLong();
                    } catch (Exception ignored) {
                        continue;
                    }
                    if (number > bestValue.getOrDefault(STAT_IDS[i], 0L)) {
                        bestValue.put(STAT_IDS[i], number);
                        bestName.put(STAT_IDS[i], name);
                    }
                }
            }
        }
        return scanned;
    }

    private void postJson(String path, String body) {
        HttpRequest request = HttpRequest.newBuilder(URI.create(botUrl + path))
                .timeout(Duration.ofSeconds(20))
                .header("Content-Type", "application/json")
                .header("x-bridge-secret", secret)
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();

        http.sendAsync(request, HttpResponse.BodyHandlers.discarding())
                .thenAccept(response -> {
                    if (response.statusCode() != 200) {
                        warnThrottled("Bridge POST " + path + " returned HTTP " + response.statusCode());
                    }
                })
                .exceptionally(error -> {
                    warnThrottled("Bridge POST " + path + " failed: " + rootMessage(error));
                    return null;
                });
    }

    private void warnThrottled(String message) {
        long now = System.currentTimeMillis();
        if (now - lastErrorLog < 60_000) {
            return;
        }
        lastErrorLog = now;
        getLogger().warning(message);
    }

    private static String rootMessage(Throwable error) {
        Throwable cause = error.getCause() != null ? error.getCause() : error;
        return cause.getMessage() != null ? cause.getMessage() : cause.getClass().getSimpleName();
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
