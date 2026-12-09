using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace PromptPalette
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length == 0)
            {
                Console.Error.WriteLine("usage: capture | paste <hwnd> <textFile> [delayMs] | type <hwnd> <textFile> | selection <hwnd> | serve");
                return 2;
            }

            try
            {
                switch (args[0].ToLowerInvariant())
                {
                    case "capture":
                        Console.Out.Write(CaptureJson());
                        return 0;
                    case "paste":
                        return Paste(args);
                    case "type":
                        return TypeText(args);
                    case "selection":
                        Console.Out.Write(GrabSelection(args));
                        return 0;
                    case "activate":
                        return ActivateWindow(args);
                    case "serve":
                        Serve();
                        return 0;
                    default:
                        Console.Error.WriteLine("unknown command");
                        return 2;
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.ToString());
                return 1;
            }
        }

        private static void Serve()
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                string response;
                try
                {
                    response = Handle(line.Trim());
                }
                catch (Exception ex)
                {
                    response = "{\"ok\":false,\"error\":" + Quote(ex.Message) + "}";
                }
                Console.Out.WriteLine(response);
                Console.Out.Flush();
            }
        }

        private static string Handle(string line)
        {
            if (line.Length == 0) return "{\"ok\":false,\"error\":\"empty\"}";
            string[] parts = line.Split('\t');
            string command = parts[0].ToLowerInvariant();

            if (command == "capture")
            {
                string json = CaptureJson();
                if (json.Contains("\"hwnd\":\"0\""))
                {
                    Thread.Sleep(120);
                    json = CaptureJson();
                }
                return "{\"ok\":true,\"target\":" + json + "}";
            }

            IntPtr target = IntPtr.Zero;
            long raw;
            if (parts.Length > 1 && long.TryParse(parts[1], out raw)) target = new IntPtr(raw);

            if (command == "paste" || command == "type")
            {
                if (parts.Length < 3) return "{\"ok\":false,\"error\":\"missing-text-file\"}";
                string text = File.ReadAllText(parts[2].Trim('"'), Encoding.UTF8);
                if (command == "paste")
                {
                    int delay = 400;
                    bool keepClipboard = false;
                    if (parts.Length > 3)
                    {
                        string[] options = parts[3].Trim().Split(' ');
                        int.TryParse(options[0], out delay);
                        keepClipboard = Array.IndexOf(options, "keep") >= 0;
                    }
                    return PasteText(target, text, delay, keepClipboard);
                }
                return TypeInto(target, text);
            }

            if (command == "selection")
            {
                return GrabSelectionJson(target);
            }

            if (command == "activate")
            {
                bool ok = WindowFocus.Activate(target, 4);
                return "{\"ok\":true,\"focused\":" + (ok ? "true" : "false") + "}";
            }

            return "{\"ok\":false,\"error\":\"unknown-command\"}";
        }

        private static int ActivateWindow(string[] args)
        {
            if (args.Length < 2) return 2;
            bool ok = WindowFocus.Activate(new IntPtr(long.Parse(args[1])), 4);
            Console.Out.Write("{\"ok\":true,\"focused\":" + (ok ? "true" : "false") + "}");
            return ok ? 0 : 4;
        }

        private static string PasteText(IntPtr target, string text, int restoreDelay, bool keepClipboard)
        {
            ClipboardSnapshot backup = ClipboardSnapshot.Capture();
            bool focused = WindowFocus.IsForeground(target) || WindowFocus.Activate(target, 6);
            long foreground = WindowFocus.ForegroundWindow.ToInt64();

            try
            {
                Clipboard.SetText(text);
            }
            catch (Exception ex)
            {
                backup.Restore();
                return "{\"ok\":false,\"error\":\"clipboard-set-failed\",\"detail\":" + Quote(ex.Message) + "}";
            }

            Thread.Sleep(50);
            SendInput.Keyboard.CtrlV();
            Thread.Sleep(Math.Max(120, restoreDelay));
            if (!keepClipboard) backup.Restore();

            return "{\"ok\":true,\"focused\":" + (focused ? "true" : "false")
                + ",\"foreground\":" + foreground + "}";
        }

        private static string TypeInto(IntPtr target, string text)
        {
            bool focused = WindowFocus.IsForeground(target) || WindowFocus.Activate(target, 6);
            SendInput.Keyboard.TypeUnicode(text);
            return "{\"ok\":true,\"focused\":" + (focused ? "true" : "false") + "}";
        }

        private static string GrabSelectionJson(IntPtr target)
        {
            ClipboardSnapshot backup = ClipboardSnapshot.Capture();
            bool focused = WindowFocus.IsForeground(target) || WindowFocus.Activate(target, 6);
            string text = "";
            bool copied = false;

            if (focused)
            {
                try { Clipboard.Clear(); } catch { }
                Thread.Sleep(40);
                SendInput.Keyboard.CtrlC();
                for (int i = 0; i < 12; i++)
                {
                    Thread.Sleep(45);
                    try
                    {
                        if (Clipboard.ContainsText())
                        {
                            text = Clipboard.GetText();
                            copied = text.Length > 0;
                            if (copied) break;
                        }
                    }
                    catch { }
                }
            }

            backup.Restore();
            return "{\"ok\":true,\"focused\":" + (focused ? "true" : "false")
                + ",\"copied\":" + (copied ? "true" : "false")
                + ",\"text\":" + Quote(text) + "}";
        }

        private static string GrabSelection(string[] args)
        {
            if (args.Length < 2) return "{\"ok\":false,\"error\":\"missing-hwnd\"}";
            return GrabSelectionJson(new IntPtr(long.Parse(args[1])));
        }

        private static int Paste(string[] args)
        {
            if (args.Length < 3) return 2;
            IntPtr target = new IntPtr(long.Parse(args[1]));
            string text = File.ReadAllText(args[2], Encoding.UTF8);
            int restoreDelay = args.Length > 3 ? int.Parse(args[3]) : 400;
            string json = PasteText(target, text, restoreDelay, false);
            Console.Out.Write(json);
            return json.Contains("\"ok\":true") ? 0 : 4;
        }

        private static int TypeText(string[] args)
        {
            if (args.Length < 3) return 2;
            IntPtr target = new IntPtr(long.Parse(args[1]));
            string text = File.ReadAllText(args[2], Encoding.UTF8);
            string json = TypeInto(target, text);
            Console.Out.Write(json);
            return json.Contains("\"ok\":true") ? 0 : 4;
        }

        private static string CaptureJson()
        {
            IntPtr hwnd = WindowFocus.ForegroundWindow;
            string process = "";
            string title = "";
            string cls = "";

            try
            {
                uint pid;
                WindowFocus.GetWindowThreadProcessId(hwnd, out pid);
                process = Process.GetProcessById((int)pid).ProcessName;
            }
            catch { }

            try { title = WindowFocus.GetTitle(hwnd); } catch { }
            try { cls = WindowFocus.GetClass(hwnd); } catch { }

            var sb = new StringBuilder();
            sb.Append('{');
            sb.Append("\"hwnd\":\"").Append(hwnd.ToInt64()).Append("\",");
            sb.Append("\"process\":\"").Append(JsonEscape(process)).Append("\",");
            sb.Append("\"title\":\"").Append(JsonEscape(title)).Append("\",");
            sb.Append("\"class\":\"").Append(JsonEscape(cls)).Append("\"");
            sb.Append('}');
            return sb.ToString();
        }

        private static string Quote(string value)
        {
            return "\"" + JsonEscape(value ?? "") + "\"";
        }

        private static string JsonEscape(string value)
        {
            var sb = new StringBuilder(value.Length + 8);
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                        else sb.Append(c);
                        break;
                }
            }
            return sb.ToString();
        }
    }

    internal static class WindowFocus
    {
        public const int SW_RESTORE = 9;
        private const int ASFW_ANY = -1;

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern IntPtr SetFocus(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);

        [DllImport("user32.dll")]
        private static extern bool AllowSetForegroundWindow(int processId);

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int x, int y, int cx, int cy, uint flags);

        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
        private const uint SWP_NOSIZE = 0x0001;
        private const uint SWP_NOMOVE = 0x0002;
        private const uint SWP_SHOWWINDOW = 0x0040;

        public static IntPtr ForegroundWindow
        {
            get { return GetForegroundWindow(); }
        }

        public static bool IsForeground(IntPtr hwnd)
        {
            return hwnd != IntPtr.Zero && GetForegroundWindow() == hwnd;
        }

        public static string GetTitle(IntPtr hwnd)
        {
            var sb = new StringBuilder(512);
            GetWindowText(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        public static string GetClass(IntPtr hwnd)
        {
            var sb = new StringBuilder(256);
            GetClassName(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        public static bool Activate(IntPtr target, int attempts)
        {
            if (target == IntPtr.Zero || !IsWindow(target)) return false;

            try { AllowSetForegroundWindow(ASFW_ANY); } catch { }
            if (IsIconic(target)) ShowWindow(target, SW_RESTORE);

            for (int i = 0; i < attempts; i++)
            {
                IntPtr foreground = GetForegroundWindow();
                if (foreground == target) return true;

                // Windows foreground lock: a synthetic ALT press releases it for this thread.
                SendInput.Keyboard.TapAlt();
                Thread.Sleep(30);

                uint targetPid;
                uint foregroundThread = GetWindowThreadProcessId(foreground, out targetPid);
                uint targetThread = GetWindowThreadProcessId(target, out targetPid);
                uint currentThread = GetCurrentThreadId();

                bool attachedForeground = false;
                bool attachedTarget = false;
                try
                {
                    if (foregroundThread != 0 && foregroundThread != currentThread)
                        attachedForeground = AttachThreadInput(currentThread, foregroundThread, true);
                    if (targetThread != 0 && targetThread != currentThread && targetThread != foregroundThread)
                        attachedTarget = AttachThreadInput(currentThread, targetThread, true);

                    SetWindowPos(target, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                    SetWindowPos(target, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
                    BringWindowToTop(target);
                    SetForegroundWindow(target);
                    SetFocus(target);
                }
                finally
                {
                    if (attachedTarget) AttachThreadInput(currentThread, targetThread, false);
                    if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
                }

                // 有的应用（Electron/WebView）切换是异步的，多给一点时间
                for (int wait = 0; wait < 6; wait++)
                {
                    Thread.Sleep(50);
                    if (GetForegroundWindow() == target) return true;
                }
            }

            return GetForegroundWindow() == target;
        }
    }

    internal static class SendInput
    {
        public static class Keyboard
        {
            private const uint INPUT_KEYBOARD = 1;
            private const uint KEYEVENTF_KEYUP = 0x0002;
            private const uint KEYEVENTF_UNICODE = 0x0004;

            private const ushort VK_CONTROL = 0x11;
            private const ushort VK_V = 0x56;
            private const ushort VK_C = 0x43;
            private const ushort VK_MENU = 0x12;

            [StructLayout(LayoutKind.Sequential)]
            private struct INPUT
            {
                public uint type;
                public InputUnion U;
            }

            [StructLayout(LayoutKind.Explicit)]
            private struct InputUnion
            {
                [FieldOffset(0)] public MOUSEINPUT mi;
                [FieldOffset(0)] public KEYBDINPUT ki;
                [FieldOffset(0)] public HARDWAREINPUT hi;
            }

            [StructLayout(LayoutKind.Sequential)]
            private struct MOUSEINPUT
            {
                public int dx;
                public int dy;
                public uint mouseData;
                public uint dwFlags;
                public uint time;
                public IntPtr dwExtraInfo;
            }

            [StructLayout(LayoutKind.Sequential)]
            private struct KEYBDINPUT
            {
                public ushort wVk;
                public ushort wScan;
                public uint dwFlags;
                public uint time;
                public IntPtr dwExtraInfo;
            }

            [StructLayout(LayoutKind.Sequential)]
            private struct HARDWAREINPUT
            {
                public uint uMsg;
                public ushort wParamL;
                public ushort wParamH;
            }

            [DllImport("user32.dll", SetLastError = true)]
            private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

            private static void Send(params INPUT[] inputs)
            {
                SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
            }

            private static INPUT Key(ushort vk, bool up)
            {
                return new INPUT
                {
                    type = INPUT_KEYBOARD,
                    U = new InputUnion
                    {
                        ki = new KEYBDINPUT
                        {
                            wVk = vk,
                            dwFlags = up ? KEYEVENTF_KEYUP : 0
                        }
                    }
                };
            }

            public static void CtrlV()
            {
                Send(Key(VK_CONTROL, false), Key(VK_V, false), Key(VK_V, true), Key(VK_CONTROL, true));
            }

            public static void CtrlC()
            {
                Send(Key(VK_CONTROL, false), Key(VK_C, false), Key(VK_C, true), Key(VK_CONTROL, true));
            }

            public static void TapAlt()
            {
                Send(Key(VK_MENU, false), Key(VK_MENU, true));
            }

            public static void TypeUnicode(string text)
            {
                foreach (char c in text)
                {
                    if (c == '\r') continue;
                    ushort code = c == '\n' ? (ushort)0x0D : c;
                    var down = new INPUT
                    {
                        type = INPUT_KEYBOARD,
                        U = new InputUnion
                        {
                            ki = new KEYBDINPUT { wVk = 0, wScan = code, dwFlags = KEYEVENTF_UNICODE }
                        }
                    };
                    var up = new INPUT
                    {
                        type = INPUT_KEYBOARD,
                        U = new InputUnion
                        {
                            ki = new KEYBDINPUT { wVk = 0, wScan = code, dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP }
                        }
                    };
                    Send(down, up);
                    Thread.Sleep(2);
                }
            }
        }
    }

    internal sealed class ClipboardSnapshot
    {
        private readonly List<KeyValuePair<string, object>> _formats = new List<KeyValuePair<string, object>>();

        public static ClipboardSnapshot Capture()
        {
            var snapshot = new ClipboardSnapshot();
            try
            {
                IDataObject data = Clipboard.GetDataObject();
                if (data == null) return snapshot;

                foreach (string format in data.GetFormats(false))
                {
                    try
                    {
                        object value = data.GetData(format, false);
                        object copy = Clone(value);
                        if (copy != null) snapshot._formats.Add(new KeyValuePair<string, object>(format, copy));
                    }
                    catch
                    {
                        // 某些私有格式无法读取，跳过即可
                    }
                }
            }
            catch
            {
            }
            return snapshot;
        }

        private static object Clone(object value)
        {
            if (value == null) return null;
            if (value is string) return value;
            if (value is string[]) return ((string[])value).Clone();
            if (value is byte[]) return ((byte[])value).Clone();
            if (value is Bitmap) return new Bitmap((Bitmap)value);
            if (value is Metafile) return new Metafile(((Metafile)value).GetHenhmetafile(), false);

            var stream = value as Stream;
            if (stream != null)
            {
                long position = 0;
                try { position = stream.Position; } catch { }
                var copy = new MemoryStream();
                stream.CopyTo(copy);
                copy.Position = 0;
                try { stream.Position = position; } catch { }
                return copy;
            }

            return null;
        }

        public void Restore()
        {
            if (_formats.Count == 0)
            {
                try { Clipboard.Clear(); } catch { }
                return;
            }

            var data = new DataObject();
            foreach (var pair in _formats)
            {
                try { data.SetData(pair.Key, pair.Value); } catch { }
            }

            try
            {
                Clipboard.SetDataObject(data, true);
            }
            catch
            {
                // 恢复失败时至少不留下提示词正文
                try { Clipboard.Clear(); } catch { }
            }
        }
    }
}
