using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

class ClaudeStandin {
  static volatile bool stopRequested = false;

  static string Quote(string a) {
    if (a.Length > 0 && a.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0) return a;
    var sb = new StringBuilder("\"");
    int bs = 0;
    foreach (char c in a) {
      if (c == '\\') { bs++; }
      else if (c == '"') { sb.Append('\\', bs * 2 + 1).Append('"'); bs = 0; }
      else { sb.Append('\\', bs).Append(c); bs = 0; }
    }
    sb.Append('\\', bs * 2).Append('"');
    return sb.ToString();
  }

  static string AccountTag() {
    string dir = Environment.GetEnvironmentVariable("CLAUDE_CONFIG_DIR") ?? "";
    string norm = dir.Replace('\\', '/');
    var m = Regex.Match(norm, @"/claude-profiles/acct-([a-z0-9_-]+)/home", RegexOptions.IgnoreCase);
    return m.Success ? m.Groups[1].Value.ToUpperInvariant() : "DEFAULT";
  }

  static void LogDirect(string phase, string sid, bool resumed, string fallbackRoot) {
    string root = Environment.GetEnvironmentVariable("FIXTURE_ROOT");
    if (string.IsNullOrEmpty(root)) root = fallbackRoot;
    if (string.IsNullOrEmpty(root)) return;
    try {
      long ms = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
      int pid = Process.GetCurrentProcess().Id;
      string acct = AccountTag();
      string line = "{\"ms\":" + ms + ",\"event\":\"" + phase + "\",\"pid\":" + pid +
        ",\"sid\":\"" + sid + "\",\"resumed\":" + (resumed ? "true" : "false") +
        ",\"account\":\"" + acct + "\"}\n";
      File.AppendAllText(Path.Combine(root, "claude-events.jsonl"), line);
    } catch {}
  }

  static void RunHelper(string phase, string sid, bool resumed) {
    string node = Environment.GetEnvironmentVariable("FIXTURE_NODE");
    string helper = Environment.GetEnvironmentVariable("FIXTURE_HOOK_FIRE");
    if (string.IsNullOrEmpty(node) || string.IsNullOrEmpty(helper)) return;
    try {
      int pid = Process.GetCurrentProcess().Id;
      string args = Quote(helper) + " " + phase + " " + pid + " " + Quote(sid) + " " + (resumed ? "1" : "0");
      var psi = new ProcessStartInfo(node, args);
      psi.UseShellExecute = false;
      psi.CreateNoWindow = true;
      using (var p = Process.Start(psi)) {
        if (p != null) p.WaitForExit(10000);
      }
    } catch {}
  }

  static int Main(string[] args) {
    string resumeId = null;
    for (int i = 0; i < args.Length; i++) {
      if (args[i] == "--version" || args[i] == "-v") {
        Console.WriteLine("2.1.100 (Claude Code)");
        return 0;
      }
      if ((args[i] == "--resume" || args[i] == "-r") && i + 1 < args.Length) {
        resumeId = args[++i];
      } else if (args[i].StartsWith("--resume=")) {
        resumeId = args[i].Substring(9);
      }
    }

    bool resumed = !string.IsNullOrEmpty(resumeId);
    string sid = resumed
      ? resumeId
      : "syn-" + Process.GetCurrentProcess().Id + "-" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    Console.CancelKeyPress += (s, e) => {
      e.Cancel = true;
      stopRequested = true;
    };

    LogDirect("starting", sid, resumed, "");
    int waited = 0;
    while (waited < 2000 && !stopRequested) {
      Thread.Sleep(50);
      waited += 50;
    }

    if (!stopRequested) {
      RunHelper("ready", sid, resumed);
      try {
        Console.OutputEncoding = Encoding.UTF8;
      } catch {}
      Console.Write("\n\u276f ");
      Console.Out.Flush();
    }

    var stdin = Console.OpenStandardInput();
    byte[] buf = new byte[128];
    var readThread = new Thread(() => {
      try {
        bool sawText = false;
        while (!stopRequested) {
          int n = stdin.Read(buf, 0, buf.Length);
          if (n <= 0) { stopRequested = true; break; }
          bool submitted = false;
          for (int j = 0; j < n; j++) {
            byte b = buf[j];
            if (b == 3 || b == 4) { stopRequested = true; break; }
            if (b == 13 || b == 10) {
              if (sawText) { submitted = true; sawText = false; }
            } else if (b >= 32 && b < 127) {
              sawText = true;
            }
          }
          if (!stopRequested && submitted) {
            RunHelper("prompt", sid, resumed);
            Console.Write("\nok\n\u276f ");
            Console.Out.Flush();
          }
        }
      } catch {
        stopRequested = true;
      }
    });
    readThread.IsBackground = true;
    readThread.Start();

    while (!stopRequested) {
      Thread.Sleep(50);
    }

    LogDirect("stopping", sid, resumed, "");
    Thread.Sleep(600);
    LogDirect("exited", sid, resumed, "");
    return 0;
  }
}
