using System;
using System.IO;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;

namespace OsmiumWrite;

public partial class MainWindow : Window
{
    private string? _currentFilePath;

    public MainWindow()
    {
        InitializeComponent();
        Loaded += MainWindow_Loaded;
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OsmiumWrite",
                "WebView2"
            );
            var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
            await WebView.EnsureCoreWebView2Async(env);

            var wwwroot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot");
            WebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                "osmiumwrite.app",
                wwwroot,
                CoreWebView2HostResourceAccessKind.Allow
            );

            WebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = true;
            WebView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            WebView.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;

            WebView.CoreWebView2.Navigate("https://osmiumwrite.app/index.html");
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Erreur d'initialisation WebView2 : {ex.Message}", "Osmium Write", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private async void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("action", out var actionProp)) return;
            var action = actionProp.GetString();

            switch (action)
            {
                case "setTitle":
                    if (root.TryGetProperty("title", out var titleProp))
                        Title = titleProp.GetString() ?? "Osmium Write";
                    break;

                case "openFile":
                    await HandleOpenFileAsync();
                    break;

                case "saveFile":
                    var content = root.TryGetProperty("content", out var cProp) ? cProp.GetString() ?? "" : "";
                    var suggestedName = root.TryGetProperty("name", out var nProp) ? nProp.GetString() ?? "Document" : "Document";
                    var forceDialog = root.TryGetProperty("saveAs", out var saProp) && saProp.GetBoolean();
                    await HandleSaveFileAsync(content, suggestedName, forceDialog);
                    break;

                case "exportPdf":
                    var pdfName = root.TryGetProperty("name", out var pnProp) ? pnProp.GetString() ?? "Document" : "Document";
                    await HandleExportPdfAsync(pdfName);
                    break;
            }
        }
        catch (Exception ex)
        {
            PostToWeb(new { action = "error", message = ex.Message });
        }
    }

    private Task HandleOpenFileAsync()
    {
        var dlg = new OpenFileDialog
        {
            Title = "Ouvrir un document",
            Filter = "Documents Osmium (*.osmium;*.clyde;*.html;*.md;*.txt)|*.osmium;*.clyde;*.html;*.md;*.txt|Tous les fichiers (*.*)|*.*"
        };

        if (dlg.ShowDialog() == true)
        {
            _currentFilePath = dlg.FileName;
            var text = File.ReadAllText(dlg.FileName);
            var ext = Path.GetExtension(dlg.FileName).ToLowerInvariant();
            PostToWeb(new
            {
                action = "fileOpened",
                path = dlg.FileName,
                name = Path.GetFileNameWithoutExtension(dlg.FileName),
                ext,
                content = text
            });
        }
        return Task.CompletedTask;
    }

    private Task HandleSaveFileAsync(string content, string suggestedName, bool forceDialog)
    {
        var targetPath = _currentFilePath;
        if (forceDialog || string.IsNullOrEmpty(targetPath))
        {
            var dlg = new SaveFileDialog
            {
                Title = "Enregistrer le document",
                FileName = suggestedName,
                DefaultExt = ".osmium",
                Filter = "Document Osmium (*.osmium)|*.osmium|Ancien format Clyde (.clyde)|*.clyde|Page HTML (*.html)|*.html|Markdown (*.md)|*.md|Texte brut (*.txt)|*.txt"
            };
            if (dlg.ShowDialog() != true) return Task.CompletedTask;
            targetPath = dlg.FileName;
            _currentFilePath = targetPath;
        }

        File.WriteAllText(targetPath, content);
        PostToWeb(new
        {
            action = "fileSaved",
            path = targetPath,
            name = Path.GetFileNameWithoutExtension(targetPath)
        });
        return Task.CompletedTask;
    }

    private async Task HandleExportPdfAsync(string suggestedName)
    {
        var dlg = new SaveFileDialog
        {
            Title = "Exporter en PDF",
            FileName = suggestedName,
            DefaultExt = ".pdf",
            Filter = "Document PDF (*.pdf)|*.pdf"
        };
        if (dlg.ShowDialog() != true) return;

        var printSettings = WebView.CoreWebView2.Environment.CreatePrintSettings();
        printSettings.ShouldPrintBackgrounds = false;
        printSettings.MarginTop = 0.6;
        printSettings.MarginBottom = 0.6;
        printSettings.MarginLeft = 0.7;
        printSettings.MarginRight = 0.7;

        var ok = await WebView.CoreWebView2.PrintToPdfAsync(dlg.FileName, printSettings);
        PostToWeb(new { action = "pdfExported", success = ok, path = dlg.FileName });
    }

    private void PostToWeb(object payload)
    {
        var json = JsonSerializer.Serialize(payload);
        WebView.CoreWebView2.PostWebMessageAsJson(json);
    }
}
