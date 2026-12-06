using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace YayaDesktop
{
    // The window: the web app fills it; the update button is drawn into the page (bottom-left
    // corner, away from the ⚡ panel and the number keypad on the right).
    class MainForm : Form
    {
        static readonly string Home = App.Server + "/app/";
        readonly WebView2 web = new WebView2();
        readonly Timer checkTimer = new Timer();
        string newVersion;      // a newer version on the server
        string newSha;
        bool updating;

        // Shown in every page of the app (it reloads now and then): the button and its states.
        const string UpdateScript = @"(() => {
  if (window.__yayaDesk) return; window.__yayaDesk = true;
  const ICON = 'M21,10.12H14.22L16.96,7.3C14.23,4.6 9.81,4.5 7.08,7.2C4.35,9.91 4.35,14.28 7.08,17C9.81,19.7 14.23,19.7 16.96,17C18.32,15.65 19,14.08 19,12.1H21C21,14.08 20.12,16.65 18.36,18.39C14.85,21.87 9.15,21.87 5.64,18.39C2.14,14.92 2.11,9.28 5.62,5.81C9.13,2.34 14.76,2.34 18.27,5.81L21,3V10.12M12.5,8V12.25L16,14.33L15.28,15.54L11,13V8H12.5Z';
  let el = null, state = null;
  const draw = () => {
    if (!state || !document.body) return;
    if (!el) {
      el = document.createElement('button');
      el.setAttribute('aria-label', 'Ilovani yangilash');
      el.style.cssText = 'position:fixed;left:14px;bottom:14px;z-index:2147483647;display:flex;align-items:center;gap:8px;height:44px;padding:0 16px 0 12px;border:0;border-radius:22px;background:#1f3bd1;color:#fff;font:600 15px system-ui,Segoe UI,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer';
      el.onclick = () => { if (state.kind === 'ready' || state.kind === 'error') window.chrome.webview.postMessage('update'); };
      document.body.appendChild(el);
    }
    const svg = '<svg width=""22"" height=""22"" viewBox=""0 0 24 24""><path fill=""#fff"" d=""' + ICON + '""/></svg>';
    const text = state.kind === 'ready' ? 'Yangilash' : state.kind === 'busy' ? 'Yuklanmoqda ' + (state.pct || 0) + '%' : 'Qayta urinish';
    el.innerHTML = svg + '<span>' + text + '</span>';
    el.title = state.kind === 'error' ? state.text : 'Yangi versiya ' + state.version + ' — bosing, ilova o\'zi yangilanadi';
    el.style.background = state.kind === 'error' ? '#c62828' : '#1f3bd1';
  };
  window.chrome.webview.addEventListener('message', (e) => { state = e.data; draw(); });
  document.addEventListener('DOMContentLoaded', draw);
})();";

        public MainForm()
        {
            Text = "Yaya";
            Icon = App.AppIcon();
            AutoScaleMode = AutoScaleMode.Dpi;
            WindowState = FormWindowState.Maximized;
            MinimumSize = new System.Drawing.Size(800, 560);
            web.Dock = DockStyle.Fill;
            Controls.Add(web);
            Load += async (s, e) =>
            {
                try
                {
                    // the page keeps running at full speed when the window is in the background
                    // (sales keep syncing, timers keep ticking)
                    CoreWebView2EnvironmentOptions opts = new CoreWebView2EnvironmentOptions("--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
                    CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, App.Data, opts);
                    await web.EnsureCoreWebView2Async(env);
                    Setup(web.CoreWebView2);
                    web.CoreWebView2.Navigate(Home);
                }
                catch (Exception ex)
                {
                    MessageBox.Show("Ilovani ochib bo'lmadi: " + ex.Message, "Yaya", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                }
            };
            checkTimer.Interval = 30 * 60 * 1000;
            checkTimer.Tick += (s, e) => CheckForUpdate();
            checkTimer.Start();
        }

        void Setup(CoreWebView2 core)
        {
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = true;
            core.AddScriptToExecuteOnDocumentCreatedAsync(UpdateScript);
            core.DocumentTitleChanged += (s, e) => { Text = "Yaya"; };
            // links to other sites open in the usual browser; the app's own stay here
            core.NewWindowRequested += (s, e) =>
            {
                e.Handled = true;
                if (e.Uri.StartsWith(App.Server, StringComparison.OrdinalIgnoreCase)) core.Navigate(e.Uri);
                else OpenOutside(e.Uri);
            };
            core.NavigationStarting += (s, e) =>
            {
                if (e.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase) && !e.Uri.StartsWith(App.Server, StringComparison.OrdinalIgnoreCase))
                {
                    e.Cancel = true;
                    OpenOutside(e.Uri);
                }
            };
            core.NavigationCompleted += (s, e) =>
            {
                if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) { Offline(); return; }
                Tell();
            };
            core.WebMessageReceived += (s, e) =>
            {
                string m = e.TryGetWebMessageAsString();
                if (m == "update") StartUpdate();
                else if (m == "retry") core.Navigate(Home);
            };
            CheckForUpdate();
        }

        static void OpenOutside(string uri)
        {
            try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); } catch { }
        }

        // no internet and the app never opened on this computer yet (afterwards the app opens
        // from the device's own copy, see mobile/public/sw.js): a plain page that tries again
        void Offline()
        {
            web.CoreWebView2.NavigateToString(@"<!doctype html><html><head><meta charset=""utf-8""><style>
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font-family:Segoe UI,system-ui,sans-serif;background:#f4f6fb;color:#1c2333}
.c{text-align:center}h1{font-size:24px;margin:0 0 8px}p{color:#667;margin:0 0 20px}
button{font:600 16px Segoe UI,sans-serif;padding:12px 26px;border:0;border-radius:12px;background:#1f3bd1;color:#fff;cursor:pointer}
</style></head><body><div class=""c""><h1>Internet yo'q</h1><p>Ulanish tiklanganda ilova o'zi ochiladi.</p>
<button onclick=""window.chrome.webview.postMessage('retry')"">Qayta urinish</button></div>
<script>setTimeout(()=>window.chrome.webview.postMessage('retry'),10000)</script></body></html>");
        }

        // ---------------------------------------------------------------- updates
        void Tell(string json = null)
        {
            if (web.CoreWebView2 == null) return;
            if (json == null)
            {
                if (newVersion == null || updating) return;
                json = "{\"kind\":\"ready\",\"version\":\"" + newVersion + "\"}";
            }
            try { web.CoreWebView2.PostWebMessageAsJson(json); } catch { }
        }

        void CheckForUpdate()
        {
            if (updating) return;
            WebClient wc = new WebClient();
            wc.Headers[HttpRequestHeader.CacheControl] = "no-cache";
            wc.DownloadStringCompleted += (s, e) =>
            {
                wc.Dispose();
                if (e.Error != null || e.Cancelled) return;
                Match v = Regex.Match(e.Result, "\"version\"\\s*:\\s*\"([0-9.]+)\"");
                Match h = Regex.Match(e.Result, "\"sha256\"\\s*:\\s*\"([0-9a-fA-F]{64})\"");
                if (!v.Success || !h.Success) return;
                Version remote;
                if (!Version.TryParse(v.Groups[1].Value, out remote)) return;
                Version mine = App.Version;
                if (remote > new Version(mine.Major, mine.Minor, Math.Max(0, mine.Build)))
                {
                    newVersion = v.Groups[1].Value;
                    newSha = h.Groups[1].Value.ToLowerInvariant();
                    Tell();
                    // trying a build: update at once, as if the button were pressed
                    if (Environment.GetEnvironmentVariable("YAYA_AUTOUPDATE") == "1") StartUpdate();
                }
            };
            try { wc.DownloadStringAsync(new Uri(App.Server + "/desktop/version.json?t=" + DateTime.UtcNow.Ticks)); } catch { wc.Dispose(); }
        }

        void Fail(string text)
        {
            updating = false;
            Tell("{\"kind\":\"error\",\"text\":\"" + text.Replace("\\", "\\\\").Replace("\"", "'") + "\",\"version\":\"" + newVersion + "\"}");
        }

        void StartUpdate()
        {
            if (updating || newVersion == null) return;
            updating = true;
            string part = Path.Combine(App.Dir, "Yaya.new.exe");
            Tell("{\"kind\":\"busy\",\"pct\":0,\"version\":\"" + newVersion + "\"}");
            WebClient wc = new WebClient();
            wc.DownloadProgressChanged += (s, e) => Tell("{\"kind\":\"busy\",\"pct\":" + e.ProgressPercentage + ",\"version\":\"" + newVersion + "\"}");
            wc.DownloadFileCompleted += (s, e) =>
            {
                wc.Dispose();
                if (e.Error != null) { Fail("Yuklab bo'lmadi: " + e.Error.Message); return; }
                try { Swap(part); }
                catch (Exception ex) { try { File.Delete(part); } catch { } Fail(ex.Message); }
            };
            try { wc.DownloadFileAsync(new Uri(App.Server + "/desktop/Yaya.exe?v=" + newVersion), part); }
            catch (Exception ex) { wc.Dispose(); Fail(ex.Message); }
        }

        // The running exe cannot be overwritten but can be renamed: old → Yaya.old.exe
        // (deleted on the next start), new → Yaya.exe, then the new one starts.
        void Swap(string part)
        {
            string sha;
            using (FileStream f = File.OpenRead(part))
            using (SHA256 h = SHA256.Create()) sha = BitConverter.ToString(h.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
            if (sha != newSha) throw new Exception("Yuklangan fayl buzilgan, qayta urinib ko'ring");
            string old = Path.Combine(App.Dir, "Yaya.old.exe");
            if (File.Exists(old)) File.Delete(old);
            File.Move(App.Exe, old);
            try { File.Move(part, App.Exe); }
            catch { File.Move(old, App.Exe); throw; }
            Process.Start(App.Exe, "--updated");
            Application.Exit();
        }
    }
}
