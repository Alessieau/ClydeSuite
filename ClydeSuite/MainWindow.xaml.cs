using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Threading;
using Microsoft.Win32;
using Microsoft.Web.WebView2.Core;

namespace ClydeSuite;

public partial class MainWindow : Window
{
    private const string AppOrigin = "https://clydesuite.app/";
    private const int MaxImportBytes = 20 * 1024 * 1024;
    private static readonly byte[] LockMagic = Encoding.ASCII.GetBytes("CLYDELOCK1");
    private DispatcherTimer? _ramTimer;

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("kernel32.dll")]
    private static extern bool SetProcessWorkingSetSize(IntPtr proc, IntPtr min, IntPtr max);

    public MainWindow()
    {
        InitializeComponent();
        MaxHeight = SystemParameters.MaximizedPrimaryScreenHeight;
        SourceInitialized += MainWindow_SourceInitialized;
        Loaded += MainWindow_Loaded;
        StateChanged += MainWindow_StateChanged;
        Closed += (_, _) => _ramTimer?.Stop();
    }

    private void BtnClose_Click(object sender, RoutedEventArgs e) => Close();
    private void BtnMinimize_Click(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
    private void BtnMaximize_Click(object sender, RoutedEventArgs e) =>
        WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;

    private void MainWindow_SourceInitialized(object? sender, EventArgs e)
    {
        try
        {
            var hwnd = new WindowInteropHelper(this).Handle;
            int darkMode = 1;
            DwmSetWindowAttribute(hwnd, 20, ref darkMode, sizeof(int));
            int cornerPref = 2;
            DwmSetWindowAttribute(hwnd, 33, ref cornerPref, sizeof(int));
        }
        catch { /* Fallback gracefully */ }
    }

    private void MainWindow_StateChanged(object? sender, EventArgs e)
    {
        OuterBorder.Padding = WindowState == WindowState.Maximized ? new Thickness(0) : new Thickness(4, 0, 4, 4);
        OuterBorder.BorderThickness = WindowState == WindowState.Maximized ? new Thickness(0) : new Thickness(1);

        if (WebView.CoreWebView2 == null) return;
        try
        {
            if (WindowState == WindowState.Minimized)
            {
                WebView.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
                TrimWorkingSet();
            }
            else
            {
                WebView.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
            }
        }
        catch { /* Ignore */ }
    }

    private static void TrimWorkingSet()
    {
        try
        {
            GC.Collect(2, GCCollectionMode.Aggressive, false);
            using var proc = Process.GetCurrentProcess();
            SetProcessWorkingSetSize(proc.Handle, (IntPtr)(-1), (IntPtr)(-1));
        }
        catch { /* Ignore */ }
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "ClydeSuite",
                "WebView2"
            );

            var options = new CoreWebView2EnvironmentOptions(
                "--js-flags=--max-old-space-size=32 --renderer-process-limit=1 --disable-background-networking --disable-component-update --disable-default-apps --disable-sync --disable-extensions --disable-speech-api --disable-breakpad --disable-gpu-shader-disk-cache --disable-features=msSmartScreenProtection,Translate,OptimizationHints,MediaRouter"
            );

            var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
            await WebView.EnsureCoreWebView2Async(env);

            var wwwroot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "wwwroot");
            var core = WebView.CoreWebView2;

            core.SetVirtualHostNameToFolderMapping(
                "clydesuite.app",
                wwwroot,
                CoreWebView2HostResourceAccessKind.Allow
            );

            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            WebView.AllowExternalDrop = true;

            core.NavigationStarting += (_, args) =>
            {
                if (!args.Uri.StartsWith(AppOrigin, StringComparison.OrdinalIgnoreCase))
                    args.Cancel = true;
            };
            core.NewWindowRequested += (_, args) => args.Handled = true;
            core.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
            core.WebMessageReceived += CoreWebView2_WebMessageReceived;

            core.Navigate($"{AppOrigin}index.html");

            _ramTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
            _ramTimer.Tick += (_, _) =>
            {
                TrimWorkingSet();
                SendRamUsage();
            };
            _ramTimer.Start();
            TrimWorkingSet();
        }
        catch (Exception ex)
        {
            MessageBox.Show($"Erreur d'initialisation WebView2 : {ex.Message}", "ClydeSuite", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private void SendRamUsage()
    {
        if (WebView.CoreWebView2 == null) return;
        try
        {
            using var proc = Process.GetCurrentProcess();
            var mb = Math.Round(proc.PrivateMemorySize64 / (1024.0 * 1024.0), 1);
            PostToWeb(new { action = "ramStats", privateMb = mb });
        }
        catch { /* Ignore */ }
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
                        Title = titleProp.GetString() ?? "ClydeSuite";
                    break;

                case "requestRam":
                    SendRamUsage();
                    break;

                case "openFile":
                    await HandleOpenFileAsync();
                    break;

                case "saveFile":
                    var content = root.TryGetProperty("content", out var cProp) ? cProp.GetString() ?? "" : "";
                    var name = root.TryGetProperty("name", out var nProp) ? nProp.GetString() ?? "Document" : "Document";
                    var ext = root.TryGetProperty("ext", out var eProp) ? eProp.GetString() ?? ".clyde" : ".clyde";
                    await HandleSaveFileAsync(content, name, ext);
                    break;

                case "saveEncrypted":
                    var encContent = root.TryGetProperty("content", out var ecProp) ? ecProp.GetString() ?? "" : "";
                    var encName = root.TryGetProperty("name", out var enProp) ? enProp.GetString() ?? "Document" : "Document";
                    var encPass = root.TryGetProperty("password", out var epProp) ? epProp.GetString() ?? "" : "";
                    await HandleSaveEncryptedAsync(encContent, encName, encPass);
                    break;

                case "decryptFile":
                    var decPath = root.TryGetProperty("path", out var dpProp) ? dpProp.GetString() ?? "" : "";
                    var decPass = root.TryGetProperty("password", out var dpwProp) ? dpwProp.GetString() ?? "" : "";
                    HandleDecryptFile(decPath, decPass);
                    break;

                case "exportPdf":
                    var pdfName = root.TryGetProperty("name", out var pnProp) ? pnProp.GetString() ?? "Document" : "Document";
                    var orientation = root.TryGetProperty("orientation", out var orProp) ? orProp.GetString() ?? "portrait" : "portrait";
                    var mTop = root.TryGetProperty("mTop", out var mtProp) ? mtProp.GetDouble() : 0.78;
                    var mBottom = root.TryGetProperty("mBottom", out var mbProp) ? mbProp.GetDouble() : 0.78;
                    var mLeft = root.TryGetProperty("mLeft", out var mlProp) ? mlProp.GetDouble() : 0.78;
                    var mRight = root.TryGetProperty("mRight", out var mrProp) ? mrProp.GetDouble() : 0.78;
                    await HandleExportPdfAsync(pdfName, orientation, mTop, mBottom, mLeft, mRight);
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
            Filter = "Fichiers ClydeSuite (*.clyde;*.clydelock;*.html;*.md;*.txt;*.csv)|*.clyde;*.clydelock;*.html;*.md;*.txt;*.csv|Tous les fichiers (*.*)|*.*"
        };

        if (dlg.ShowDialog() != true) return Task.CompletedTask;

        var info = new FileInfo(dlg.FileName);
        if (info.Length > MaxImportBytes)
        {
            PostToWeb(new { action = "error", message = "Fichier trop volumineux (max 20 Mo)." });
            return Task.CompletedTask;
        }

        var ext = Path.GetExtension(dlg.FileName).ToLowerInvariant();
        var docName = Path.GetFileNameWithoutExtension(dlg.FileName);

        if (ext == ".clydelock")
        {
            PostToWeb(new { action = "promptDecrypt", path = dlg.FileName, name = docName });
            return Task.CompletedTask;
        }

        var text = File.ReadAllText(dlg.FileName, Encoding.UTF8);
        PostToWeb(new { action = "fileOpened", name = docName, ext, content = text });
        return Task.CompletedTask;
    }

    private Task HandleSaveFileAsync(string content, string suggestedName, string defaultExt)
    {
        var dlg = new SaveFileDialog
        {
            Title = "Exporter / Enregistrer",
            FileName = SanitizeFileName(suggestedName),
            DefaultExt = defaultExt,
            Filter = "Document ClydeWrite (*.clyde)|*.clyde|Markdown (*.md)|*.md|Page HTML (*.html)|*.html|Tableau CSV (*.csv)|*.csv|Texte brut (*.txt)|*.txt"
        };
        if (dlg.ShowDialog() == true)
        {
            var encoding = Path.GetExtension(dlg.FileName).Equals(".csv", StringComparison.OrdinalIgnoreCase)
                ? new UTF8Encoding(true)
                : new UTF8Encoding(false);
            File.WriteAllText(dlg.FileName, content, encoding);
            PostToWeb(new { action = "fileSaved", path = dlg.FileName });
        }
        return Task.CompletedTask;
    }

    private Task HandleSaveEncryptedAsync(string content, string suggestedName, string password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < 4)
        {
            PostToWeb(new { action = "error", message = "Le mot de passe doit contenir au moins 4 caractères." });
            return Task.CompletedTask;
        }

        var dlg = new SaveFileDialog
        {
            Title = "Enregistrer un document chiffré (AES-256-GCM)",
            FileName = SanitizeFileName(suggestedName),
            DefaultExt = ".clydelock",
            Filter = "Document chiffré ClydeSuite (*.clydelock)|*.clydelock"
        };
        if (dlg.ShowDialog() != true) return Task.CompletedTask;

        byte[] salt = RandomNumberGenerator.GetBytes(16);
        byte[] nonce = RandomNumberGenerator.GetBytes(12);
        byte[] key = Rfc2898DeriveBytes.Pbkdf2(password, salt, 210_000, HashAlgorithmName.SHA256, 32);
        byte[] plaintext = Encoding.UTF8.GetBytes(content);
        byte[] ciphertext = new byte[plaintext.Length];
        byte[] tag = new byte[16];

        try
        {
            using var aes = new AesGcm(key, 16);
            aes.Encrypt(nonce, plaintext, ciphertext, tag);

            using var fs = new FileStream(dlg.FileName, FileMode.Create, FileAccess.Write, FileShare.None);
            fs.Write(LockMagic);
            fs.Write(salt);
            fs.Write(nonce);
            fs.Write(tag);
            fs.Write(ciphertext);

            PostToWeb(new { action = "fileSaved", encrypted = true, path = dlg.FileName });
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(plaintext);
        }

        return Task.CompletedTask;
    }

    private void HandleDecryptFile(string path, string password)
    {
        if (string.IsNullOrEmpty(path) || !File.Exists(path))
        {
            PostToWeb(new { action = "error", message = "Fichier introuvable." });
            return;
        }

        byte[] data = File.ReadAllBytes(path);
        const int headerLen = 10 + 16 + 12 + 16;
        if (data.Length < headerLen || !data.AsSpan(0, 10).SequenceEqual(LockMagic))
        {
            PostToWeb(new { action = "error", message = "Format de fichier chiffré invalide." });
            return;
        }

        ReadOnlySpan<byte> salt = data.AsSpan(10, 16);
        ReadOnlySpan<byte> nonce = data.AsSpan(26, 12);
        ReadOnlySpan<byte> tag = data.AsSpan(38, 16);
        ReadOnlySpan<byte> ciphertext = data.AsSpan(54);

        byte[] key = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, 210_000, HashAlgorithmName.SHA256, 32);
        byte[] plaintext = new byte[ciphertext.Length];

        try
        {
            using var aes = new AesGcm(key, 16);
            aes.Decrypt(nonce, ciphertext, tag, plaintext);
            string jsonOrHtml = Encoding.UTF8.GetString(plaintext);
            PostToWeb(new
            {
                action = "fileOpened",
                name = Path.GetFileNameWithoutExtension(path),
                ext = ".clyde",
                content = jsonOrHtml
            });
        }
        catch (CryptographicException)
        {
            PostToWeb(new { action = "error", message = "Mot de passe incorrect ou fichier corrompu." });
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(plaintext);
        }
    }

    private async Task HandleExportPdfAsync(string suggestedName, string orientation, double mTop, double mBottom, double mLeft, double mRight)
    {
        var dlg = new SaveFileDialog
        {
            Title = "Exporter en PDF",
            FileName = SanitizeFileName(suggestedName),
            DefaultExt = ".pdf",
            Filter = "Document PDF (*.pdf)|*.pdf"
        };
        if (dlg.ShowDialog() != true) return;

        var printSettings = WebView.CoreWebView2.Environment.CreatePrintSettings();
        printSettings.ShouldPrintBackgrounds = false;
        printSettings.Orientation = string.Equals(orientation, "landscape", StringComparison.OrdinalIgnoreCase)
            ? CoreWebView2PrintOrientation.Landscape
            : CoreWebView2PrintOrientation.Portrait;
        printSettings.MarginTop = Math.Clamp(mTop, 0.15, 2.5);
        printSettings.MarginBottom = Math.Clamp(mBottom, 0.15, 2.5);
        printSettings.MarginLeft = Math.Clamp(mLeft, 0.15, 2.5);
        printSettings.MarginRight = Math.Clamp(mRight, 0.15, 2.5);

        var ok = await WebView.CoreWebView2.PrintToPdfAsync(dlg.FileName, printSettings);
        PostToWeb(new { action = "pdfExported", success = ok });
    }

    private static string SanitizeFileName(string name)
    {
        foreach (char c in Path.GetInvalidFileNameChars())
            name = name.Replace(c, '_');
        return string.IsNullOrWhiteSpace(name) ? "Document" : name.Trim();
    }

    private void PostToWeb(object payload)
    {
        WebView.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
    }
}
