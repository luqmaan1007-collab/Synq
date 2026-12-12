package dev.synq.minecraft;

import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

/**
 * Lightweight Paper-side Synq game adapter.
 *
 * It performs no idle polling, GPU work, socket binding or background scheduling.
 * Commands execute on Paper's command thread and only deliver to online players.
 * Remote Synq connectivity is provided by a separately configured client/peer transport,
 * not by opening an unauthenticated public listener in the Minecraft server.
 */
public final class SynqBridgePlugin extends JavaPlugin {
    @Override
    public void onEnable() {
        getLogger().info("SynqBridge enabled: event-driven in-game messaging adapter ready.");
    }

    @Override
    public void onDisable() {
        // No worker threads or sockets are kept alive by this plugin.
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (args.length == 1 && args[0].equalsIgnoreCase("status")) {
            sender.sendMessage("SynqBridge: enabled; idle; no background tasks; online-player messaging only.");
            return true;
        }

        if (args.length >= 3 && args[0].equalsIgnoreCase("send")) {
            if (!sender.hasPermission("synq.message")) {
                sender.sendMessage("You do not have permission to use Synq messaging.");
                return true;
            }
            String targetName = args[1];
            Player target = Bukkit.getPlayerExact(targetName);
            if (target == null) {
                sender.sendMessage("That player is not online.");
                return true;
            }
            String message = String.join(" ", java.util.Arrays.copyOfRange(args, 2, args.length)).trim();
            if (message.isEmpty() || message.length() > 2000) {
                sender.sendMessage("Message must contain 1–2000 characters.");
                return true;
            }
            target.sendMessage("[Synq] " + sender.getName() + ": " + message);
            sender.sendMessage("Synq message delivered to " + target.getName() + ".");
            return true;
        }

        if (args.length >= 2 && args[0].equalsIgnoreCase("broadcast")) {
            if (!sender.hasPermission("synq.broadcast")) {
                sender.sendMessage("You do not have permission to broadcast.");
                return true;
            }
            String message = String.join(" ", java.util.Arrays.copyOfRange(args, 1, args.length)).trim();
            if (message.isEmpty() || message.length() > 2000) {
                sender.sendMessage("Message must contain 1–2000 characters.");
                return true;
            }
            Bukkit.broadcastMessage("[Synq] " + sender.getName() + ": " + message);
            return true;
        }

        sender.sendMessage("Usage: /synq status | /synq send <online-player> <message> | /synq broadcast <message>");
        return true;
    }
}
