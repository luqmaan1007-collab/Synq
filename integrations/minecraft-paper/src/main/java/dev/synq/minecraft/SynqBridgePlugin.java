package dev.synq.minecraft;

import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import java.net.*;
import java.nio.charset.StandardCharsets;

/** Paper bridge. Uses the Synq ONX datagram endpoint; no WebRTC/TURN. */
public final class SynqBridgePlugin extends JavaPlugin {
  private DatagramSocket socket;
  @Override public void onEnable(){ try { socket=new DatagramSocket(); getLogger().info("SynqBridge online; configure ONX endpoint to enable remote routing."); } catch(Exception e){ getLogger().severe("Synq socket init failed: "+e.getMessage()); } }
  @Override public void onDisable(){ if(socket!=null)socket.close(); }
  @Override public boolean onCommand(CommandSender sender, Command command, String label, String[] args){
    if(args.length==1 && args[0].equalsIgnoreCase("status")){sender.sendMessage("SynqBridge: "+(socket!=null&&!socket.isClosed()?"local transport ready":"offline"));return true;}
    if(args.length>=2 && args[0].equalsIgnoreCase("send") && sender instanceof Player p){ if(!p.hasPermission("synq.admin")){p.sendMessage("No permission.");return true;} String msg=String.join(" ",java.util.Arrays.copyOfRange(args,1,args.length)); getLogger().info("Synq admin message queued: "+msg); p.sendMessage("Synq: message accepted locally; configure ONX peer route for delivery.");return true; }
    sender.sendMessage("Usage: /synq status | /synq send <message>");return true;
  }
}
