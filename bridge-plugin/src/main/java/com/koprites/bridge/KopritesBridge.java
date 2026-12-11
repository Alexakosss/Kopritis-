package com.koprites.bridge;

import io.papermc.paper.event.player.AsyncChatEvent;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.Bukkit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;

public final class KopritesBridge extends JavaPlugin implements Listener {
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
