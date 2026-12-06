// Yaya — Windows desktop app (2026-12-05).
// A small window around the Yaya web app (https://.../app/) drawn by WebView2, the Edge
// engine that ships with Windows 10/11: no browser of its own, so it stays light on memory.
//  * First start = install: the exe copies itself to %LOCALAPPDATA%\Yaya2, puts "Yaya" on
//    the desktop and in the Start menu, and runs from there.
//  * Logins stay: the web app's data (sign-in, monoblock pairing, settings) lives in
//    %LOCALAPPDATA%\Yaya2\Data, which an update never touches.
//  * Updates: every 30 minutes (and at start) it asks the server for desktop/version.json.
//    When a newer version is there a small "Yangilash" button appears in the bottom-left
//    corner; one press downloads the new Yaya.exe, checks it (SHA-256), swaps it for the
//    running one and starts it again. The pages themselves update with every server
//    deploy without this (they are loaded from the server).
// Built with the C# compiler that comes with .NET Framework 4 (desktop\build.ps1);
// written in C# 5 on purpose.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Yaya")]
[assembly: AssemblyProduct("Yaya")]
[assembly: AssemblyCompany("Yaya")]

namespace YayaDesktop
{
    static class App
    {
        // YAYA_SERVER / YAYA_DIR: only for trying a build against a local server
        public static readonly string Server = (Environment.GetEnvironmentVariable("YAYA_SERVER") ?? "https://yaya2-production.up.railway.app").TrimEnd('/');
        public static string Dir = Environment.GetEnvironmentVariable("YAYA_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Yaya2");
        public static string Exe { get { return Path.Combine(Dir, "Yaya.exe"); } }
        public static string Bin { get { return Path.Combine(Dir, "bin"); } }
        public static string Data { get { return Path.Combine(Dir, "Data"); } }
        public static Version Version { get { return Assembly.GetExecutingAssembly().GetName().Version; } }
        public static string VersionText { get { Version v = Version; return v.Major + "." + v.Minor + "." + v.Build; } }

        [STAThread]
        static int Main(string[] args)
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
            ServicePointManager.DefaultConnectionLimit = 8;
            Dpi.Aware();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool updated = Array.IndexOf(args, "--updated") >= 0;
            string self = Assembly.GetExecutingAssembly().Location;

            // not in its own folder yet: install (or update the installed copy) and run that
            if (!string.Equals(Path.GetFullPath(self), Path.GetFullPath(Exe), StringComparison.OrdinalIgnoreCase))
            {
                try { Install(self); }
                catch (Exception e) { MessageBox.Show("O'rnatib bo'lmadi: " + e.Message, "Yaya", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
                Process.Start(Exe);
                return 0;
            }

            // one window at a time (after an update the old one may still be closing)
            bool mine;
            Mutex one = new Mutex(true, "Yaya2DesktopApp", out mine);
            if (!mine && !(updated && Wait(one))) return 0;

            // the old exe of an update: removed as soon as its window has closed
            new Thread(() =>
            {
                string old = Path.Combine(Dir, "Yaya.old.exe");
                for (int i = 0; i < 30 && File.Exists(old); i++)
                {
                    try { File.Delete(old); } catch { Thread.Sleep(1000); }
                }
            }) { IsBackground = true }.Start();
            try { Unpack(); }
            catch (Exception e) { MessageBox.Show("Ilova fayllarini ochib bo'lmadi: " + e.Message, "Yaya", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
            AppDomain.CurrentDomain.AssemblyResolve += (s, e) =>
            {
                string file = Path.Combine(Bin, new AssemblyName(e.Name).Name + ".dll");
                return File.Exists(file) ? Assembly.LoadFrom(file) : null;
            };
            Run();
            GC.KeepAlive(one);
            return 0;
        }

        // the old window closing after an update hands the lock over (an exit without letting go counts too)
        static bool Wait(Mutex m)
        {
            try { return m.WaitOne(15000); }
            catch (AbandonedMutexException) { return true; }
        }

        // the WebView2 types load only after AssemblyResolve is set
        [MethodImpl(MethodImplOptions.NoInlining)]
        static void Run()
        {
            if (!Browser.RuntimeReady())
            {
                if (MessageBox.Show("Kompyuterda Microsoft Edge WebView2 yo'q. Uni o'rnatish sahifasini ochaymi?", "Yaya",
                    MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                    Process.Start("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                return;
            }
            Application.Run(new MainForm());
        }

        static void Install(string self)
        {
            Directory.CreateDirectory(Dir);
            // the installed one may be running: it is renamed away, then replaced
            if (File.Exists(Exe))
            {
                string old = Path.Combine(Dir, "Yaya.old.exe");
                try { if (File.Exists(old)) File.Delete(old); } catch { }
                try { File.Move(Exe, old); } catch { }
            }
            File.Copy(self, Exe, true);
            if (Environment.GetEnvironmentVariable("YAYA_DIR") != null) return; // a trial build: no shortcuts
            Shortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Yaya.lnk"));
            Shortcut(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Yaya.lnk"));
        }

        static void Shortcut(string path)
        {
            try
            {
                Type t = Type.GetTypeFromProgID("WScript.Shell");
                object shell = Activator.CreateInstance(t);
                object lnk = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { path });
                Type lt = lnk.GetType();
                lt.InvokeMember("TargetPath", BindingFlags.SetProperty, null, lnk, new object[] { Exe });
                lt.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, lnk, new object[] { Dir });
                lt.InvokeMember("IconLocation", BindingFlags.SetProperty, null, lnk, new object[] { Exe + ",0" });
                lt.InvokeMember("Description", BindingFlags.SetProperty, null, lnk, new object[] { "Yaya" });
                lt.InvokeMember("Save", BindingFlags.InvokeMethod, null, lnk, null);
            }
            catch { /* a shortcut is a comfort, not a must */ }
        }

        // The WebView2 libraries travel inside the exe; they are written next to it once per version.
        static void Unpack()
        {
            Directory.CreateDirectory(Bin);
            string loader = Environment.Is64BitProcess ? "WebView2Loader.x64.dll" : "WebView2Loader.x86.dll";
            Write("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.Core.dll");
            Write("Microsoft.Web.WebView2.WinForms.dll", "Microsoft.Web.WebView2.WinForms.dll");
            Write(loader, "WebView2Loader.dll");
        }
        static void Write(string resource, string file)
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
            {
                if (s == null) throw new Exception(resource + " topilmadi");
                string path = Path.Combine(Bin, file);
                if (File.Exists(path) && new FileInfo(path).Length == s.Length) return;
                using (FileStream f = File.Create(path)) s.CopyTo(f);
            }
        }

        public static Icon AppIcon()
        {
            try { return Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { return null; }
        }
    }

    // Sharp text on high-DPI screens (125 %, 150 % — most monoblocks): without this Windows
    // draws the window at 100 % and stretches the picture, which looks blurred.
    static class Dpi
    {
        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int value);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        public static void Aware()
        {
            try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { } // per monitor v2 (Windows 10 1703+)
            try { if (SetProcessDpiAwareness(2) == 0) return; } catch { }                  // per monitor (Windows 8.1)
            try { SetProcessDPIAware(); } catch { }                                       // system (older)
        }
    }

    static class Browser
    {
        [MethodImpl(MethodImplOptions.NoInlining)]
        public static bool RuntimeReady()
        {
            try
            {
                Microsoft.Web.WebView2.Core.CoreWebView2Environment.SetLoaderDllFolderPath(App.Bin);
                return !string.IsNullOrEmpty(Microsoft.Web.WebView2.Core.CoreWebView2Environment.GetAvailableBrowserVersionString());
            }
            catch { return false; }
        }
    }
}
