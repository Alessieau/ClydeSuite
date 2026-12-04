using System;
using System.Windows;
using Microsoft.Win32;

namespace Osmium;

public partial class App : Application
{
    public static string? StartupCollabLink { get; private set; }

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        if (e.Args.Length > 0 && (e.Args[0].StartsWith("osmium://", StringComparison.OrdinalIgnoreCase) || e.Args[0].StartsWith("clydesuite://", StringComparison.OrdinalIgnoreCase)))
        {
            StartupCollabLink = e.Args[0];
        }
        RegisterUriProtocol();
    }

    private static void RegisterUriProtocol()
    {
        try
        {
            var exePath = Environment.ProcessPath;
            if (string.IsNullOrEmpty(exePath)) return;
            using var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\osmium");
            key.SetValue("", "URL:Osmium Protocol");
            key.SetValue("URL Protocol", "");
            using var cmdKey = key.CreateSubKey(@"shell\open\command");
            cmdKey.SetValue("", $"\"{exePath}\" \"%1\"");
        }
        catch { /* Non-fatal if restricted */ }
    }
}
