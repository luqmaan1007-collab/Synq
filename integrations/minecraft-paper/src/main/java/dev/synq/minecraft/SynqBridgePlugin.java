package dev.synq.minecraft;

import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

/** Minimal Paper bridge: no idle polling, sockets, timers, or background workers. */
public final class SynqBridgePlugin extends JavaPlugin {
  @Override public void onEnable() {
    getLogger().info("SynqBridge enabled (idle, no background workers).");
  }
  @Override public void onDisable() { }

  @Override public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
    if (args.length == 1 && args[0].equalsIgnoreCase("status")) {
      sender.sendMessage("SynqBridge: enabled; idle; local bridge ready; remote peer transport not configured.");
      return true;
    }
    if (args.length >= 3 && args[0].equalsIgnoreCase("msg")) {
      Player target = Bukkit.getPlayerExact(args[1]);
      if (target == null) { sender.sendMessage("Player is not online."); return true; }
      if (sender instanceof Player player && !player.hasPermission("synq.message")) {
        sender.sendMessage("You do not have permission to use Synq messaging.");
        return true;
      }
      String message = String.join(" ", java.util.Arrays.copyOfRange(args, 2, args.length)).trim();
      if (message.isEmpty()) { sender.sendMessage("Message cannot be empty."); return true; }
      target.sendMessage("§8[§aSynq§8] §f" + sender.getName() + ": " + message);
      sender.sendMessage("§8[§aSynq§8] §fMessage delivered to " + target.getName() + " on this server.");
      return true;
    }
    if (args.length == 1 && args[0].equalsIgnoreCase("id") && sender instanceof Player player) {
      sender.sendMessage("Synq peer identity: synq:mc:" + player.getUniqueId());
      return true;
    }
    sender.sendMessage("Usage: /synq <status|id|msg <player> <message>>");
    return true;
  }
}
